/**
 * Bank reconciliation: read a bank statement (Excel or CSV as banks export them: HDFC, ICICI, SBI, Axis, Kotak…),
 * and match its lines with approved payments (withdrawals) and receipts (deposits).
 */
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';

export interface StatementLine {
  row: number;
  date: string; // yyyy-mm-dd
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balance: number | null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Bank statement dates: dd/mm/yy(yy), dd-mm-yyyy, dd.mm.yy, dd-Mon-yyyy, dd Mon yyyy, ISO, or an Excel date. */
export function parseBankDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[\s/.\-]([A-Za-z]{3,9}|\d{1,2})[\s/.\-,]+(\d{2,4})$/.exec(s);
  if (!m) return null;
  const mo = /^\d+$/.test(m[2]) ? Number(m[2]) : MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = Number(m[1]);
  if (!mo || mo > 12 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const amount = (v: unknown): number => {
  if (typeof v === 'number') return Math.abs(v);
  const s = String(v ?? '').replace(/[₹,\s]|INR|Rs\.?/gi, '').replace(/(Cr|Dr)$/i, '');
  const n = Number(s);
  return Number.isFinite(n) ? Math.abs(n) : 0;
};

const cell = (v: ExcelJS.CellValue): unknown => {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return (v as { result: unknown }).result;
    if ('richText' in v) return (v as { richText: Array<{ text: string }> }).richText.map((t) => t.text).join('');
    if ('text' in v) return (v as { text: unknown }).text;
  }
  return v;
};

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      rows.push(row); // empty lines are kept so row numbers match the file
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Reads the transactions of a statement; the header row is found by its column titles. */
export async function readStatement(buf: Buffer, fileName: string): Promise<StatementLine[]> {
  let grid: unknown[][];
  if (/\.csv$/i.test(fileName) || !(buf[0] === 0x50 && buf[1] === 0x4b)) {
    grid = csvRows(buf.toString('utf8').replace(/^﻿/, ''));
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    grid = [];
    ws.eachRow({ includeEmpty: true }, (r) => grid.push((r.values as ExcelJS.CellValue[]).slice(1).map(cell)));
  }
  const isHeader = (r: unknown[]) => {
    const t = r.map((x) => String(x ?? '').toLowerCase());
    return t.some((x) => /date/.test(x)) && t.some((x) => /withdraw|debit|dr\b/.test(x)) && t.some((x) => /deposit|credit|cr\b/.test(x));
  };
  const h = grid.findIndex(isHeader);
  if (h < 0) return [];
  const titles = grid[h].map((x) => String(x ?? '').toLowerCase().trim());
  const find = (re: RegExp, not?: RegExp) => titles.findIndex((t) => re.test(t) && !(not && not.test(t)));
  const c = {
    // The transaction date; "value date" only when it is the only date column.
    date: find(/date/, /value/) >= 0 ? find(/date/, /value/) : find(/date/),
    desc: find(/narration|description|particulars|remarks|details/),
    ref: find(/chq|cheque|ref/),
    debit: find(/withdraw|debit|dr\b/),
    credit: find(/deposit|credit|cr\b/),
    balance: find(/balance/),
  };
  const out: StatementLine[] = [];
  for (let i = h + 1; i < grid.length; i++) {
    const r = grid[i];
    const date = parseBankDate(r[c.date]);
    const debit = c.debit >= 0 ? amount(r[c.debit]) : 0;
    const credit = c.credit >= 0 ? amount(r[c.credit]) : 0;
    if (!date || (!debit && !credit)) continue; // totals, opening balance and footer rows
    const ref = c.ref >= 0 ? String(r[c.ref] ?? '').trim() : '';
    out.push({ row: i + 1, date, description: String(r[c.desc] ?? '').replace(/\s+/g, ' ').trim().slice(0, 500), reference: ref && !/^0+$/.test(ref) ? ref.slice(0, 100) : null, debit, credit, balance: c.balance >= 0 && String(r[c.balance] ?? '').trim() ? amount(r[c.balance]) : null });
  }
  return out;
}

export const dedupKey = (l: StatementLine) => crypto.createHash('sha256').update([l.date, l.description, l.reference ?? '', l.debit.toFixed(2), l.credit.toFixed(2), l.balance?.toFixed(2) ?? ''].join('|')).digest('hex').slice(0, 32);

export interface BookPayment {
  id: string;
  direction: string;
  date: string;
  amount: number;
  reference: string | null;
}

const refToken = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Best payment for a bank line: same direction and amount, dated within `days` of the bank date. A payment whose
 * reference (UTR / cheque number) appears in the line wins; otherwise only a single candidate is taken, so an
 * ambiguous line is left for a person to match.
 */
export function bestMatch(line: { date: string; description: string; reference: string | null; debit: number; credit: number }, payments: BookPayment[], days = 7): BookPayment | null {
  const dir = line.debit > 0 ? 'OUT' : 'IN';
  const amt = line.debit > 0 ? line.debit : line.credit;
  const t = new Date(line.date).getTime();
  const cands = payments.filter((p) => p.direction === dir && Math.abs(p.amount - amt) < 0.005 && Math.abs(new Date(p.date).getTime() - t) <= days * 86_400_000);
  const text = refToken(`${line.description} ${line.reference ?? ''}`);
  const byRef = cands.filter((p) => {
    const r = refToken(p.reference);
    return r.length >= 4 && text.includes(r);
  });
  if (byRef.length === 1) return byRef[0];
  if (byRef.length > 1) return null;
  return cands.length === 1 ? cands[0] : null;
}
