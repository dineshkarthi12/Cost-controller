/**
 * Reads a photo of a supplier's delivery challan (delivery note / DC / invoice-cum-challan) and matches
 * it to an open purchase order of the project, so the storekeeper's GRN form is filled for checking.
 *
 * Uses the Anthropic API (ANTHROPIC_API_KEY), like the labour sheet reader. Nothing is saved here: the
 * storekeeper checks every quantity against what actually arrived before saving the GRN.
 */
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { D, matchMaterial, unitFactor } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { AppError, notFound } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { aiCreate, labourSheetAiConfigured, LABOUR_SHEET_MODEL, MAX_SHEET_IMAGE_BYTES, type SheetImageType } from './labourSheetAi.js';

export const challanReaderConfigured = labourSheetAiConfigured;

export const challanSchema = z.object({
  supplier: z.string().nullable(),
  challanNo: z.string().nullable(),
  date: z.string().nullable(),
  vehicleNo: z.string().nullable(),
  poNumber: z.string().nullable(),
  items: z.array(z.object({ description: z.string(), qty: z.number().nullable(), unit: z.string().nullable() })).max(200),
  unreadable: z.array(z.string()).max(100),
});
export type ExtractedChallan = z.infer<typeof challanSchema>;

const nullable = (t: string) => ({ type: [t, 'null'] });
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['supplier', 'challanNo', 'date', 'vehicleNo', 'poNumber', 'items', 'unreadable'],
  properties: {
    supplier: { ...nullable('string'), description: 'Name of the company that sent the goods' },
    challanNo: { ...nullable('string'), description: 'Delivery challan / DC / delivery note / invoice number' },
    date: { ...nullable('string'), description: 'Challan date as YYYY-MM-DD, or null' },
    vehicleNo: { ...nullable('string'), description: 'Vehicle / lorry number, e.g. TN 09 AB 1234' },
    poNumber: { ...nullable('string'), description: 'Our purchase order number if written (PO No., Order ref.)' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description', 'qty', 'unit'],
        properties: {
          description: { type: 'string', description: 'Item description as written, including size and grade' },
          qty: { ...nullable('number'), description: 'Quantity delivered, only when written' },
          unit: { ...nullable('string'), description: 'Unit as written: Bags, MT, Kg, Nos, Mtr, Sqm, Cum, Ltr…' },
        },
      },
    },
    unreadable: { type: 'array', items: { type: 'string' }, description: 'Anything that could not be read with confidence' },
  },
} as const;

const SYSTEM = `You read photos of delivery challans (delivery notes, DCs, invoice-cum-challans, weighbridge slips) for Indian construction sites and return their content as JSON.

Rules:
- One entry in items per goods line, in the order written. Skip totals, tax, freight, loading and other charges.
- qty is the quantity delivered on this challan (not an ordered or balance quantity); unit as written.
- Keep sizes and grades in the description (e.g. "TMT 12 mm Fe500D", "OPC 53 Grade cement", "CPVC pipe 3/4 inch").
- When a weighbridge or net weight is the delivered quantity (steel, aggregates), use it with its unit.
- Never invent numbers. List anything you cannot read with confidence in unreadable.`;

export async function extractChallan(image: Buffer, mediaType: SheetImageType): Promise<ExtractedChallan> {
  if (!challanReaderConfigured()) throw new AppError(503, 'AI_NOT_CONFIGURED', 'Reading challan photos needs an Anthropic API key (ANTHROPIC_API_KEY) set by the administrator. You can fill the GRN by hand.');
  if (image.length > MAX_SHEET_IMAGE_BYTES) throw new AppError(413, 'IMAGE_TOO_LARGE', 'The photo is larger than 5 MB. Take it again at a lower resolution.');
  let msg: Anthropic.Beta.BetaMessage;
  try {
    msg = await aiCreate({
      model: LABOUR_SHEET_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> } },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: image.toString('base64') } }, { type: 'text', text: 'Read this delivery challan.' }] }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AppError(503, 'AI_NOT_CONFIGURED', 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.');
    if (e instanceof Anthropic.RateLimitError) throw new AppError(429, 'AI_BUSY', 'The photo reader is busy. Try again in a minute, or fill the GRN by hand.');
    if (e instanceof Anthropic.BadRequestError) throw new AppError(422, 'AI_REJECTED', 'The photo could not be read. Try a clearer photo, or fill the GRN by hand.');
    if (e instanceof Anthropic.APIError || e instanceof Anthropic.APIConnectionError) {
      logger.warn({ err: e }, 'challan extraction failed');
      throw new AppError(502, 'AI_UNAVAILABLE', 'The photo reader is not reachable right now. Fill the GRN by hand, or try again later.');
    }
    throw e;
  }
  if (msg.stop_reason === 'refusal') throw new AppError(422, 'AI_REJECTED', 'The photo could not be read. Fill the GRN by hand.');
  if (msg.stop_reason === 'max_tokens') throw new AppError(422, 'AI_INCOMPLETE', 'The challan is too long to read in one photo.');
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  let parsed: ExtractedChallan;
  try {
    parsed = challanSchema.parse(JSON.parse(text));
  } catch {
    throw new AppError(502, 'AI_BAD_OUTPUT', 'The photo reader returned something unexpected. Try again, or fill the GRN by hand.');
  }
  parsed.items = parsed.items.map((i) => ({ ...i, description: i.description.trim() })).filter((i) => i.description);
  if (parsed.date && !/^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) parsed.date = null;
  return parsed;
}

const OPEN_PO = ['APPROVED', 'PARTIALLY_RECEIVED'];
const alnum = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const words = (s: string | null | undefined) => new Set((s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !['pvt', 'ltd', 'private', 'limited', 'and', 'the', 'company', 'traders', 'enterprises', 'agencies', 'india'].includes(w)));

export interface ChallanLine {
  poLineId: string;
  label: string;
  qty: string | null;
  pendingQty: string;
  challanText: string;
  note?: string;
}
export interface ChallanMatch {
  po: { id: string; number: string; supplier: string } | null;
  /** Open POs of the project, most likely first, when the PO is not certain. */
  candidates: Array<{ id: string; number: string; supplier: string; matchedItems: number }>;
  lines: ChallanLine[];
  unmatched: ExtractedChallan['items'];
  notes: string[];
}

type OpenPo = { id: string; number: string; supplier: { name: string }; lines: Array<{ id: string; lineNo: number; description: string; qty: unknown; unit: string; receivedQty: unknown; material: { code: string; name: string } | null }> };

/** Challan items matched to the open lines of one PO (by material name or line description, unit converted). */
function matchLines(po: OpenPo, items: ExtractedChallan['items']) {
  const open = po.lines.filter((l) => D(l.qty as string).gt(D(l.receivedQty as string)));
  const refs = open.flatMap((l) => [
    { id: l.id, code: l.material?.code ?? '', name: l.material?.name ?? l.description },
    { id: l.id, code: '', name: l.description },
  ]);
  const used = new Set<string>();
  const lines: ChallanLine[] = [];
  const unmatched: ExtractedChallan['items'] = [];
  for (const it of items) {
    let hit = matchMaterial(it.description, refs.filter((r) => !used.has(r.id)));
    // A single open line and a single challan item are taken to be the same goods.
    if (!hit && open.length === 1 && items.length === 1 && !used.has(open[0].id)) hit = refs[0];
    if (!hit) {
      unmatched.push(it);
      continue;
    }
    used.add(hit.id);
    const l = open.find((x) => x.id === hit!.id)!;
    const pending = D(l.qty as string).minus(D(l.receivedQty as string));
    const f = it.unit ? unitFactor(it.unit, l.unit) : D(1);
    const qty = it.qty !== null && f ? D(it.qty).times(f).toDecimalPlaces(4) : null;
    const note =
      it.qty === null ? 'Quantity not readable: enter it' : !f ? `Challan unit “${it.unit}” differs from the PO unit ${l.unit}: enter the quantity in ${l.unit}` : qty!.gt(pending) ? `More than still pending on the PO (${pending.toString()} ${l.unit})` : undefined;
    lines.push({ poLineId: l.id, label: `#${l.lineNo} ${l.description} (${D(l.qty as string).toString()} ${l.unit})`, qty: qty ? qty.toString() : null, pendingQty: pending.toString(), challanText: `${it.description}${it.qty !== null ? ` — ${it.qty} ${it.unit ?? ''}`.trimEnd() : ''}`, ...(note ? { note } : {}) });
  }
  return { lines, unmatched };
}

/** Finds the PO a challan belongs to (or uses the chosen one) and matches its items to the PO's open lines. */
export async function matchChallan(db: Db, projectId: string, ch: ExtractedChallan, poId?: string | null): Promise<ChallanMatch> {
  const pos: OpenPo[] = await db.purchaseOrder.findMany({
    where: { projectId, status: { in: OPEN_PO }, ...(poId ? { id: poId } : {}) },
    select: { id: true, number: true, supplier: { select: { name: true } }, lines: { orderBy: { lineNo: 'asc' }, select: { id: true, lineNo: true, description: true, qty: true, unit: true, receivedQty: true, material: { select: { code: true, name: true } } } } },
    orderBy: { orderDate: 'desc' },
    take: 200,
  });
  if (poId && !pos.length) throw notFound('Open PO');
  const notes: string[] = [];
  const supplierWords = words(ch.supplier);
  const scored = pos
    .map((po) => {
      const m = matchLines(po, ch.items);
      const byNumber = !!ch.poNumber && alnum(ch.poNumber).length >= 3 && (alnum(po.number) === alnum(ch.poNumber) || alnum(po.number).endsWith(alnum(ch.poNumber)) || alnum(ch.poNumber).endsWith(alnum(po.number)));
      const sw = words(po.supplier.name);
      const bySupplier = [...supplierWords].some((w) => sw.has(w));
      return { po, m, byNumber, bySupplier, score: (byNumber ? 100 : 0) + (bySupplier ? 10 : 0) + m.lines.length };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  // Sure enough: the chosen PO, the PO number written on the challan, or a clear best match by supplier and items.
  const sure = !!best && (!!poId || best.byNumber || (best.m.lines.length > 0 && (best.bySupplier || !second) && (!second || best.score > second.score)));
  const candidates = scored.slice(0, 5).map((s) => ({ id: s.po.id, number: s.po.number, supplier: s.po.supplier.name, matchedItems: s.m.lines.length }));
  if (!pos.length) notes.push('There is no approved PO waiting for delivery on this project.');
  else if (!sure) notes.push('The PO could not be identified for certain: choose it, and the items are matched again.');
  if (sure && ch.supplier && !best.bySupplier && !poId) notes.push(`Supplier on the challan (“${ch.supplier}”) differs from the PO supplier (${best.po.supplier.name}): check it.`);
  return {
    po: sure ? { id: best.po.id, number: best.po.number, supplier: best.po.supplier.name } : null,
    candidates,
    lines: sure ? best.m.lines : [],
    unmatched: sure ? best.m.unmatched : ch.items,
    notes,
  };
}
