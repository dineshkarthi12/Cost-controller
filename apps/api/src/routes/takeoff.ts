import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { D, qty, takeoffDifference, takeoffLineQty, takeoffTotals, zDecimal } from '@toprock/shared';
import { prisma, transaction } from '../lib/prisma.js';
import { param, parseBody } from '../lib/http.js';
import { businessRule, conflict, notFound, validationError } from '../lib/errors.js';
import { isoDate, toDateOnly, today } from '../lib/dates.js';
import { ctxOf } from '../middleware/auth.js';
import { assertCan, assertProjectAccess, can } from '../services/access.js';
import { audit } from '../services/audit.js';
import { nextNumber } from '../services/numbering.js';
import { syncBoqFromTakeoff, takeoffLinkAllowed } from '../services/takeoff.js';

/** Quantity take-off as a measurement sheet per BOQ item: Nos × L × B × D lines, deductions, totals into the BOQ. */
export const takeoffRouter = Router({ mergeParams: true });

takeoffRouter.use(async (req, _res, next) => {
  await assertProjectAccess(prisma, ctxOf(req), param(req, 'projectId'));
  next();
});

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Date must be YYYY-MM-DD').transform((v) => v.slice(0, 10));
const dim = zDecimal(4).refine((v) => !v.startsWith('-'), 'Use a deduction line instead of a negative dimension').nullish();
const lineSchema = z.object({
  id: z.string().nullish(),
  location: z.string().trim().max(200).nullish(),
  description: z.string().trim().max(500).nullish(),
  drawingRef: z.string().trim().max(100).nullish(),
  nos: dim,
  length: dim,
  width: dim,
  depth: dim,
  isDeduction: z.boolean().default(false),
  date: ymd.nullish(),
  remarks: z.string().trim().max(500).nullish(),
});
const sheetSchema = z.object({ lines: z.array(lineSchema).max(500), qtyFromTakeoff: z.boolean().optional(), expectedUpdatedAt: z.string().optional() });
const linkSchema = z.object({ boqItemIds: z.array(z.string()).min(1).max(2000), qtyFromTakeoff: z.boolean() });

const itemSelect = { id: true, itemCode: true, boqRef: true, description: true, section: true, unit: true, estimatedQty: true, contractQty: true, unitRate: true, takeoffQty: true, qtyFromTakeoff: true, isActive: true, updatedAt: true } as const;
type ItemRow = { id: string; itemCode: string; contractQty: unknown; takeoffQty: unknown; [k: string]: unknown };

function withDiff<T extends ItemRow>(i: T, lineCount: number) {
  const d = i.takeoffQty === null ? null : takeoffDifference(String(i.takeoffQty), String(i.contractQty));
  return { ...i, lineCount, difference: d?.difference ?? null, differencePct: d?.pct ?? null };
}

/** BOQ items with their take-off totals (the left-hand list of the sheet screen). */
takeoffRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { status: true } });
  const [items, counts] = await Promise.all([
    prisma.boqItem.findMany({ where: { projectId }, select: itemSelect, orderBy: { itemCode: 'asc' } }),
    prisma.quantityTakeoff.groupBy({ by: ['boqItemId'], where: { projectId }, _count: { _all: true } }),
  ]);
  const count = new Map(counts.map((c) => [c.boqItemId, c._count._all]));
  const rows = items.sort((a, b) => a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true })).map((i) => withDiff(i, count.get(i.id) ?? 0));
  const measured = rows.filter((r) => r.lineCount > 0);
  res.json({
    items: rows,
    summary: { items: rows.length, measured: measured.length, linked: rows.filter((r) => r.qtyFromTakeoff).length, differing: measured.filter((r) => r.difference !== null && !D(r.difference).isZero()).length, lines: measured.reduce((a, r) => a + r.lineCount, 0) },
    projectStatus: project.status,
    linkAllowed: takeoffLinkAllowed(project.status),
    canManage: can(ctx, 'boq.manage', projectId),
  });
});

/** Excel: one measurement sheet (all BOQ items with their lines) and an abstract comparing take-off with BOQ. */
takeoffRouter.get('/export.xlsx', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true } });
  const items = await prisma.boqItem.findMany({ where: { projectId, rel_quantityTakeoff_boqItem: { some: {} } }, select: { ...itemSelect, rel_quantityTakeoff_boqItem: { orderBy: [{ lineNo: 'asc' }, { createdAt: 'asc' }] } } });
  items.sort((a, b) => a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true }));
  const wb = new ExcelJS.Workbook();
  const ms = wb.addWorksheet('Measurement sheet');
  ms.columns = [{ width: 8 }, { width: 46 }, { width: 14 }, { width: 9 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 13 }, { width: 8 }, { width: 28 }];
  ms.addRow([`${project.code} — ${project.name}: quantity take-off`]).font = { bold: true, size: 13 };
  ms.addRow([]);
  const head = ms.addRow(['Sl.', 'Description / location', 'Drawing', 'Nos', 'L', 'B', 'D / H', 'Quantity', 'Unit', 'Remarks']);
  head.font = { bold: true };
  head.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }));
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  for (const i of items) {
    const r = ms.addRow([i.itemCode, i.description]);
    r.font = { bold: true };
    i.rel_quantityTakeoff_boqItem.forEach((l, n) => {
      const row = ms.addRow([n + 1, [l.location, l.description].filter(Boolean).join(' — ') || '', l.drawingRef ?? '', num(l.nos), num(l.length), num(l.width), num(l.depth), (l.isDeduction ? -1 : 1) * Number(l.quantity), i.unit, l.isDeduction ? `Deduction${l.remarks ? ` — ${l.remarks}` : ''}` : (l.remarks ?? '')]);
      if (l.isDeduction) row.font = { color: { argb: 'FFB91C1C' } };
    });
    const t = takeoffTotals(i.rel_quantityTakeoff_boqItem.map((l) => ({ quantity: l.quantity.toString(), isDeduction: l.isDeduction })));
    const tot = ms.addRow(['', `Total ${i.itemCode}${D(t.deductions).gt(0) ? ` (gross ${t.gross} − deductions ${t.deductions})` : ''}`, '', '', '', '', '', Number(t.net), i.unit]);
    tot.font = { bold: true };
    tot.getCell(8).border = { top: { style: 'thin' }, bottom: { style: 'double' } };
    ms.addRow([]);
  }
  ms.getColumn(8).numFmt = '#,##0.000';
  const ab = wb.addWorksheet('Abstract');
  ab.columns = [{ header: 'Item', width: 10 }, { header: 'Description', width: 50 }, { header: 'Unit', width: 8 }, { header: 'Take-off qty', width: 14 }, { header: 'BOQ qty', width: 14 }, { header: 'Difference', width: 14 }, { header: 'Diff %', width: 9 }, { header: 'Lines', width: 7 }];
  ab.getRow(1).font = { bold: true };
  for (const i of items) {
    const d = takeoffDifference(String(i.takeoffQty ?? 0), String(i.contractQty));
    ab.addRow([i.itemCode, i.description, i.unit, Number(i.takeoffQty ?? 0), Number(i.contractQty), Number(d.difference), d.pct === null ? null : Number(d.pct), i.rel_quantityTakeoff_boqItem.length]);
  }
  for (const c of [4, 5, 6]) ab.getColumn(c).numFmt = '#,##0.000';
  ab.getColumn(7).numFmt = '0.0%';
  await audit(prisma, ctx, { action: 'EXPORT', entityType: 'quantityTakeoff', entityId: projectId, projectId, summary: `Quantity take-off exported (${items.length} BOQ items)` });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${project.code}-quantity-takeoff.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

/** Link / unlink BOQ items: their contract quantity follows the take-off total. */
takeoffRouter.post('/link', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const data = parseBody(linkSchema, req.body);
  const out = await transaction(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { status: true } });
    if (data.qtyFromTakeoff && !takeoffLinkAllowed(project.status)) throw businessRule('Contract quantities of a live project change through variations, not the take-off. Linking is for tender and planning stage.');
    const items = await tx.boqItem.findMany({ where: { id: { in: data.boqItemIds }, projectId }, select: { id: true, itemCode: true } });
    if (items.length !== new Set(data.boqItemIds).size) throw validationError('BOQ item not found in this project');
    await tx.boqItem.updateMany({ where: { id: { in: items.map((i) => i.id) } }, data: { qtyFromTakeoff: data.qtyFromTakeoff } });
    for (const i of items) await syncBoqFromTakeoff(tx, i.id);
    await audit(tx, ctx, { action: data.qtyFromTakeoff ? 'TAKEOFF_LINKED' : 'TAKEOFF_UNLINKED', entityType: 'boqItem', entityId: projectId, projectId, summary: `${items.length} BOQ item(s) ${data.qtyFromTakeoff ? 'now take their contract quantity from the take-off' : 'unlinked from the take-off'}: ${items.slice(0, 10).map((i) => i.itemCode).join(', ')}${items.length > 10 ? '…' : ''}` });
    return { updated: items.length };
  });
  res.json(out);
});

/** One BOQ item's measurement sheet. */
takeoffRouter.get('/:boqItemId', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const item = await prisma.boqItem.findFirst({ where: { id: param(req, 'boqItemId'), projectId }, select: itemSelect });
  if (!item) throw notFound('BOQ item');
  const lines = await prisma.quantityTakeoff.findMany({ where: { boqItemId: item.id }, orderBy: [{ lineNo: 'asc' }, { createdAt: 'asc' }], include: { createdBy: { select: { name: true } } } });
  const totals = takeoffTotals(lines.map((l) => ({ quantity: l.quantity.toString(), isDeduction: l.isDeduction })));
  res.json({ item: withDiff(item, lines.length), lines, totals });
});

/**
 * Saves the whole sheet of one BOQ item: lines with an id are updated, new lines are numbered,
 * lines left out are removed. The BOQ item's take-off total (and linked quantities) follow.
 */
takeoffRouter.put('/:boqItemId', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const data = parseBody(sheetSchema, req.body);
  const out = await transaction(async (tx) => {
    const item = await tx.boqItem.findFirst({ where: { id: param(req, 'boqItemId'), projectId }, select: { ...itemSelect, project: { select: { status: true } } } });
    if (!item) throw notFound('BOQ item');
    if (data.expectedUpdatedAt && new Date(data.expectedUpdatedAt).getTime() !== item.updatedAt.getTime()) throw conflict('This BOQ item or its take-off was changed by someone else. Reload and try again.');
    if (data.qtyFromTakeoff && !item.qtyFromTakeoff && !takeoffLinkAllowed(item.project.status)) throw businessRule('Contract quantities of a live project change through variations, not the take-off.');
    const existing = await tx.quantityTakeoff.findMany({ where: { boqItemId: item.id } });
    const byId = new Map(existing.map((e) => [e.id, e]));
    const keep = new Set<string>();
    const errors: Record<string, string[]> = {};
    let n = 0;
    for (const [idx, l] of data.lines.entries()) {
      const empty = [l.nos, l.length, l.width, l.depth].every((v) => v === null || v === undefined || v === '' || D(v).isZero());
      if (empty) {
        if (l.location || l.description) errors[`lines.${idx}`] = ['Enter at least one of Nos, L, B or D'];
        continue;
      }
      const calc = takeoffLineQty(l);
      n++;
      const row = { location: l.location || null, description: l.description || null, drawingRef: l.drawingRef || null, nos: l.nos ?? null, length: l.length ?? null, width: l.width ?? null, depth: l.depth ?? null, isDeduction: l.isDeduction, quantity: calc.quantity, formula: calc.formula, remarks: l.remarks || null, lineNo: n };
      if (l.id && byId.has(l.id)) {
        keep.add(l.id);
        await tx.quantityTakeoff.update({ where: { id: l.id }, data: { ...row, ...(l.date ? { date: toDateOnly(l.date)! } : {}) } });
      } else {
        const date = toDateOnly(l.date ?? isoDate(today()))!;
        const number = await nextNumber(tx, { orgId: ctx.orgId, projectId, docType: 'QTO', date });
        await tx.quantityTakeoff.create({ data: { ...row, projectId, boqItemId: item.id, number, date, createdById: ctx.user.id } });
      }
    }
    if (Object.keys(errors).length) throw validationError('Some lines have no dimensions', { fieldErrors: errors });
    const removed = existing.filter((e) => !keep.has(e.id));
    if (removed.length) await tx.quantityTakeoff.deleteMany({ where: { id: { in: removed.map((r) => r.id) } } });
    if (data.qtyFromTakeoff !== undefined && data.qtyFromTakeoff !== item.qtyFromTakeoff) await tx.boqItem.update({ where: { id: item.id }, data: { qtyFromTakeoff: data.qtyFromTakeoff } });
    const updated = await syncBoqFromTakeoff(tx, item.id);
    await audit(tx, ctx, {
      action: 'TAKEOFF_SAVED',
      entityType: 'boqItem',
      entityId: item.id,
      projectId,
      summary: `Take-off of ${item.itemCode}: ${n} line(s), total ${updated?.takeoffQty ? qty(updated.takeoffQty.toString()) : '—'} ${item.unit}${removed.length ? `, ${removed.length} line(s) removed` : ''}`,
      before: { takeoffQty: item.takeoffQty, contractQty: item.contractQty, estimatedQty: item.estimatedQty, lines: existing.length },
      after: { takeoffQty: updated?.takeoffQty ?? null, contractQty: updated?.contractQty, estimatedQty: updated?.estimatedQty, lines: n },
    });
    return item.id;
  });
  const item = await prisma.boqItem.findUniqueOrThrow({ where: { id: out }, select: itemSelect });
  const lines = await prisma.quantityTakeoff.findMany({ where: { boqItemId: out }, orderBy: [{ lineNo: 'asc' }, { createdAt: 'asc' }], include: { createdBy: { select: { name: true } } } });
  res.json({ item: withDiff(item, lines.length), lines, totals: takeoffTotals(lines.map((l) => ({ quantity: l.quantity.toString(), isDeduction: l.isDeduction }))) });
});
