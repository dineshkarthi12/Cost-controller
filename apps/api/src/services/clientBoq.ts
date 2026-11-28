import ExcelJS from 'exceljs';
import { D, money, rupeesInWords } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { notFound, validationError } from '../lib/errors.js';
import { isoDate, today } from '../lib/dates.js';
import { estimateFor, type EstimateSnapshot } from './estimate.js';
import { getOrgSettings } from './settings.js';
import { renderPdf } from './pdf.js';
import { getBrand, logoMimeType, type Brand } from './brand.js';

export interface ClientBoqRow {
  sl: number;
  itemCode: string;
  description: string;
  unit: string;
  qty: string;
  rate: string | null;
  amount: string | null;
}
export interface ClientBoq {
  brand: Brand;
  letterhead: { name: string; lines: string[] };
  title: string;
  meta: Array<[string, string]>;
  priced: boolean;
  approved: boolean;
  sourceLabel: string;
  sections: Array<{ name: string; rows: ClientBoqRow[]; subtotal: string | null }>;
  total: string | null;
  totalInWords: string | null;
  fileBase: string;
}

/**
 * The BOQ as sent to the client. Source: a saved estimate version (default: the latest approved
 * one, else the current estimate). Priced rates carry the estimate's markups (overheads,
 * contingency, profit) spread over the cost rates, rounded to paise; amount = qty × rate.
 */
export async function buildClientBoq(db: Db, orgId: string, projectId: string, opts: { source?: string; priced: boolean }): Promise<ClientBoq> {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true, location: true, client: { select: { name: true } }, tender: { select: { number: true, name: true, clientName: true, client: { select: { name: true } } } } } });
  let snap: EstimateSnapshot;
  let sourceLabel: string;
  let approved = false;
  const source = opts.source ?? 'auto';
  const latestApproved = source === 'auto' ? await db.estimateVersion.findFirst({ where: { projectId, status: 'APPROVED' }, orderBy: { versionNo: 'desc' } }) : null;
  if (source === 'current' || (source === 'auto' && !latestApproved)) {
    snap = (await estimateFor(db, projectId)).estimate;
    sourceLabel = 'Current estimate (not approved)';
  } else {
    const v = latestApproved ?? (await db.estimateVersion.findFirst({ where: { id: source, projectId } }));
    if (!v) throw validationError('Estimate version not found in this project');
    snap = v.snapshot as unknown as EstimateSnapshot;
    approved = v.status === 'APPROVED';
    sourceLabel = `Estimate v${v.versionNo}${v.label ? ` (${v.label})` : ''}${approved ? ', approved' : ` — ${v.status.toLowerCase()}, not approved`}`;
  }
  if (!snap.items.length) throw notFound('BOQ items');
  const factor = D(snap.totals.direct).isZero() ? D(1) : D(snap.totals.total).div(D(snap.totals.direct));
  const sections: ClientBoq['sections'] = [];
  let sl = 0;
  let total = D(0);
  const items = [...snap.items].sort((a, b) => a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true }));
  for (const i of items) {
    const name = i.section?.trim() || 'General';
    let sec = sections.find((s) => s.name === name);
    if (!sec) sections.push((sec = { name, rows: [], subtotal: opts.priced ? '0.00' : null }));
    const rate = opts.priced ? money(D(i.unitRate).times(factor)) : null;
    const amount = rate ? money(D(i.qty).times(D(rate))) : null;
    sec.rows.push({ sl: ++sl, itemCode: i.itemCode, description: i.description, unit: i.unit, qty: D(i.qty).toString(), rate, amount });
    if (amount) {
      sec.subtotal = money(D(sec.subtotal!).plus(D(amount)));
      total = total.plus(D(amount));
    }
  }
  const org = await db.organisation.findFirstOrThrow({ where: { projects: { some: { id: projectId } } }, select: { id: true, name: true } });
  const lh = (await getOrgSettings(db, org.id)).letterhead;
  const contact = [lh.phone && `Tel: ${lh.phone}`, lh.email && `Email: ${lh.email}`, lh.website].filter(Boolean).join(' · ');
  const clientName = project.tender?.client?.name ?? project.tender?.clientName ?? project.client?.name ?? '—';
  return {
    brand: await getBrand(db, orgId),
    letterhead: { name: lh.legalName || org.name, lines: [lh.address, contact, lh.gstin && `GSTIN: ${lh.gstin}`].filter((x): x is string => !!x) },
    title: opts.priced ? 'Bill of Quantities (priced)' : 'Bill of Quantities',
    meta: [
      ['Project', project.tender?.name ?? project.name],
      ['Client', clientName],
      ['Tender / ref.', project.tender?.number ?? project.code],
      ['Location', project.location ?? '—'],
      ['Date', isoDate(today()) ?? ''],
      ['Items', String(sl)],
    ],
    priced: opts.priced,
    approved,
    sourceLabel,
    sections,
    total: opts.priced ? money(total) : null,
    totalInWords: opts.priced ? rupeesInWords(total) : null,
    fileBase: `${project.tender?.number ?? project.code}-BOQ${opts.priced ? '-priced' : ''}`,
  };
}

const inr = (v: string) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function clientBoqXlsx(b: ClientBoq): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BOQ', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }, views: [{ showGridLines: false }] });
  ws.columns = [{ width: 6 }, { width: 10 }, { width: 58 }, { width: 8 }, { width: 12 }, { width: 14 }, { width: 18 }];
  let r = 1;
  if (b.brand.logo) {
    const img = wb.addImage({ buffer: b.brand.logo as unknown as ExcelJS.Buffer, extension: logoMimeType(b.brand.logo) === 'image/jpeg' ? 'jpeg' : 'png' });
    ws.addImage(img, { tl: { col: 0, row: 0 }, ext: { width: 170, height: 42 } });
    r = 4;
  }
  const line = (text: string, font: Partial<ExcelJS.Font>, align: 'left' | 'center' | 'right' = 'left') => {
    ws.mergeCells(r, 1, r, 7);
    const c = ws.getCell(r, 1);
    c.value = text;
    c.font = font;
    c.alignment = { horizontal: align, wrapText: true };
    r++;
  };
  line(b.letterhead.name, { bold: true, size: 14, color: { argb: 'FF14306B' } });
  for (const l of b.letterhead.lines) line(l, { size: 9, color: { argb: 'FF5B6475' } });
  r++;
  line(b.title.toUpperCase(), { bold: true, size: 13 }, 'center');
  for (const [k, v] of b.meta) {
    ws.getCell(r, 1).value = `${k}:`;
    ws.getCell(r, 1).font = { bold: true, size: 9 };
    ws.mergeCells(r, 1, r, 2);
    ws.mergeCells(r, 3, r, 7);
    ws.getCell(r, 3).value = v;
    ws.getCell(r, 3).font = { size: 9 };
    r++;
  }
  if (!b.approved) line(`Draft: ${b.sourceLabel}`, { italic: true, size: 9, color: { argb: 'FFB45309' } });
  r++;
  const head = ws.getRow(r);
  head.values = ['Sl.', 'Item', 'Description', 'Unit', 'Quantity', 'Rate (₹)', 'Amount (₹)'];
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14306B' } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  ws.views = [{ state: 'frozen', ySplit: r, showGridLines: false }];
  r++;
  const border = { top: { style: 'thin' as const, color: { argb: 'FFD5DAE3' } }, bottom: { style: 'thin' as const, color: { argb: 'FFD5DAE3' } } };
  for (const s of b.sections) {
    ws.mergeCells(r, 1, r, 7);
    const sc = ws.getCell(r, 1);
    sc.value = s.name;
    sc.font = { bold: true, color: { argb: 'FF14306B' } };
    sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6EBF5' } };
    r++;
    for (const x of s.rows) {
      const row = ws.getRow(r);
      row.values = [x.sl, x.itemCode, x.description, x.unit, Number(x.qty), x.rate === null ? null : Number(x.rate), x.amount === null ? null : Number(x.amount)];
      row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
      row.eachCell((c) => (c.border = border));
      r++;
    }
    if (s.subtotal !== null) {
      const row = ws.getRow(r);
      ws.mergeCells(r, 1, r, 6);
      row.getCell(1).value = `Total — ${s.name}`;
      row.getCell(1).alignment = { horizontal: 'right' };
      row.getCell(7).value = Number(s.subtotal);
      row.font = { bold: true };
      r++;
    }
  }
  if (b.total !== null) {
    r++;
    if (b.sections.length > 1) {
      line('SUMMARY', { bold: true });
      for (const s of b.sections) {
        ws.mergeCells(r, 1, r, 6);
        ws.getCell(r, 1).value = s.name;
        ws.getCell(r, 7).value = Number(s.subtotal);
        r++;
      }
    }
    ws.mergeCells(r, 1, r, 6);
    ws.getCell(r, 1).value = 'GRAND TOTAL (excluding GST)';
    ws.getCell(r, 1).alignment = { horizontal: 'right' };
    ws.getCell(r, 7).value = Number(b.total);
    ws.getRow(r).font = { bold: true, size: 11 };
    ws.getCell(r, 7).border = { top: { style: 'thin' }, bottom: { style: 'double' } };
    r++;
    line(b.totalInWords!, { italic: true, size: 9 });
  }
  ws.getColumn(5).numFmt = '#,##0.000';
  ws.getColumn(6).numFmt = '#,##,##0.00';
  ws.getColumn(7).numFmt = '#,##,##0.00';
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function clientBoqPdf(b: ClientBoq): Promise<Buffer> {
  const rows: Array<Record<string, string>> = [];
  for (const s of b.sections) {
    rows.push({ _style: 'section', _text: s.name });
    for (const x of s.rows) rows.push({ sl: String(x.sl), item: x.itemCode, description: x.description, unit: x.unit, qty: Number(x.qty).toLocaleString('en-IN', { maximumFractionDigits: 3 }), rate: x.rate ? inr(x.rate) : '', amount: x.amount ? inr(x.amount) : '' });
    if (s.subtotal !== null) rows.push({ _style: 'subtotal', description: `Total — ${s.name}`, amount: inr(s.subtotal) });
  }
  return renderPdf({
    brand: b.brand,
    title: b.title,
    subtitle: [b.letterhead.name, ...b.letterhead.lines].join('\n'),
    meta: [...b.meta, ...(b.approved ? [] : ([['Status', `DRAFT — ${b.sourceLabel}`]] as Array<[string, string]>))],
    columns: [
      { key: 'sl', label: 'Sl.', width: 4, align: 'center' },
      { key: 'item', label: 'Item', width: 7 },
      { key: 'description', label: 'Description', width: 44 },
      { key: 'unit', label: 'Unit', width: 6, align: 'center' },
      { key: 'qty', label: 'Quantity', width: 10, align: 'right' },
      { key: 'rate', label: 'Rate (INR)', width: 12, align: 'right' },
      { key: 'amount', label: 'Amount (INR)', width: 15, align: 'right' },
    ],
    rows,
    totals: b.total !== null ? [...(b.sections.length > 1 ? b.sections.map((s) => [s.name, inr(s.subtotal!)] as [string, string]) : []), ['Grand total (excl. GST)', inr(b.total)]] : undefined,
    footerNotes: b.total !== null ? [`Amount in words: ${b.totalInWords}`, 'Rates are exclusive of GST, which is payable extra as applicable.'] : ['Rates and amounts to be quoted by the bidder.'],
    footer: `${b.letterhead.name} · ${b.meta.find((m) => m[0] === 'Tender / ref.')?.[1] ?? ''}`,
  });
}
