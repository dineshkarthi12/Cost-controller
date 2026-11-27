/**
 * GST helpers on the server:
 *  - e-invoice JSON (NIC schema 1.1) for a client RA bill, to upload on the invoice registration portal;
 *  - GSTR-2B (B2B sheet) reading and matching against approved supplier invoices.
 */
import ExcelJS from 'exceljs';
import { D, GST_STATES, normaliseInvoiceNo, validateGstin } from '@toprock/shared';

const ddmmyyyy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
const num = (v: unknown) => Number(D(String(v ?? 0)).toFixed(2));

/** Splits a one-line address into the parts the portal wants: address line, place and PIN. */
export function splitAddress(address: string | null | undefined): { addr1: string; loc: string; pin: number | null } {
  const a = (address ?? '').replace(/\s+/g, ' ').trim();
  const pinM = /\b(\d{6})\b(?!.*\b\d{6}\b)/.exec(a);
  const pin = pinM ? Number(pinM[1]) : null;
  const withoutPin = pinM ? a.replace(pinM[0], '').replace(/[,\s-]+$/, '') : a;
  const parts = withoutPin.split(',').map((p) => p.trim()).filter(Boolean);
  const loc = parts.length > 1 ? parts[parts.length - 1] : '';
  const addr1 = (parts.length > 1 ? parts.slice(0, -1).join(', ') : withoutPin).slice(0, 100);
  return { addr1, loc: loc.slice(0, 50), pin };
}

export interface EInvoiceInput {
  bill: { number: string; invoiceNo: string | null; invoiceDate: Date | null; currentWorkValue: unknown; taxAmount: unknown; periodFrom: Date; periodTo: Date; billSeq: number };
  seller: { gstin: string; legalName: string; address: string };
  buyer: { gstin: string | null; legalName: string; address: string | null };
  sac: string;
  projectName: string;
}

/** e-invoice JSON for one client bill, and what is missing before the portal will accept it. */
export function buildEInvoice(i: EInvoiceInput): { json: Record<string, unknown>; issues: string[] } {
  const issues: string[] = [];
  const s = validateGstin(i.seller.gstin);
  if (!s.ok) issues.push(`Company GSTIN (Settings → Letterhead): ${i.seller.gstin ? s.error : 'not entered'}`);
  const b = validateGstin(i.buyer.gstin ?? '');
  if (!b.ok) issues.push(`Client GSTIN (${i.buyer.legalName}): ${i.buyer.gstin ? b.error : 'not entered on the client party'}`);
  if (!i.bill.invoiceNo) issues.push('Invoice number: record the client certification (invoice number and date) first');
  else if (i.bill.invoiceNo.length > 16) issues.push('Invoice number: the portal allows at most 16 characters');
  if (!i.bill.invoiceDate) issues.push('Invoice date: record the client certification first');
  const sa = splitAddress(i.seller.address);
  const ba = splitAddress(i.buyer.address);
  if (!sa.pin) issues.push('Company address needs a 6-digit PIN code (Settings → Letterhead)');
  if (!ba.pin) issues.push('Client address needs a 6-digit PIN code (client party record)');

  const taxable = num(i.bill.currentWorkValue);
  const tax = num(i.bill.taxAmount);
  const rate = taxable ? Math.round((tax / taxable) * 1000) / 10 : 0;
  const intra = s.ok && b.ok && s.stateCode === b.stateCode;
  const cgst = intra ? Math.round((tax / 2) * 100) / 100 : 0;
  const sgst = intra ? Math.round((tax - cgst) * 100) / 100 : 0;
  const igst = intra ? 0 : tax;
  const total = Math.round((taxable + tax) * 100) / 100;
  const json = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: 'INV', No: i.bill.invoiceNo ?? i.bill.number, Dt: i.bill.invoiceDate ? ddmmyyyy(i.bill.invoiceDate) : '' },
    SellerDtls: { Gstin: s.gstin, LglNm: i.seller.legalName.slice(0, 100), Addr1: sa.addr1, Loc: sa.loc || GST_STATES[s.stateCode ?? ''] || '', Pin: sa.pin, Stcd: s.stateCode ?? '' },
    BuyerDtls: { Gstin: b.gstin, LglNm: i.buyer.legalName.slice(0, 100), Pos: b.stateCode ?? s.stateCode ?? '', Addr1: ba.addr1, Loc: ba.loc || GST_STATES[b.stateCode ?? ''] || '', Pin: ba.pin, Stcd: b.stateCode ?? '' },
    ItemList: [
      {
        SlNo: '1',
        PrdDesc: `Works contract — RA bill ${i.bill.billSeq} (${ddmmyyyy(i.bill.periodFrom)} to ${ddmmyyyy(i.bill.periodTo)}), ${i.projectName}`.slice(0, 300),
        IsServc: 'Y',
        HsnCd: i.sac,
        Qty: 1,
        Unit: 'OTH',
        UnitPrice: taxable,
        TotAmt: taxable,
        AssAmt: taxable,
        GstRt: rate,
        IgstAmt: igst,
        CgstAmt: cgst,
        SgstAmt: sgst,
        TotItemVal: total,
      },
    ],
    ValDtls: { AssVal: taxable, CgstVal: cgst, SgstVal: sgst, IgstVal: igst, TotInvVal: total },
  };
  return { json, issues };
}

export interface Gstr2bRow {
  row: number;
  gstin: string;
  name: string;
  invoiceNo: string;
  invoiceDate: string | null;
  invoiceValue: number;
  taxableValue: number;
  tax: number;
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object' && 'result' in v) return cellText((v as { result: ExcelJS.CellValue }).result);
  if (typeof v === 'object' && 'richText' in v) return (v as { richText: Array<{ text: string }> }).richText.map((t) => t.text).join('');
  if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text);
  return String(v);
};
const toNum = (s: string) => {
  const n = Number(s.replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const toIsoDate = (s: string): string | null => {
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[-/.](\d{1,2}|[A-Za-z]{3})[-/.](\d{2,4})$/.exec(s.trim());
  if (!m) return null;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const mo = /^\d+$/.test(m[2]) ? Number(m[2]) : months.indexOf(m[2].toLowerCase()) + 1;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return mo ? `${y}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};

/** Reads the B2B sheet of a GSTR-2B Excel downloaded from the GST portal (header rows found by their text). */
export async function readGstr2b(buf: Buffer): Promise<{ rows: Gstr2bRow[]; sheet: string }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const sheet = wb.worksheets.find((w) => /^b2b$/i.test(w.name.trim())) ?? wb.worksheets.find((w) => /b2b/i.test(w.name) && !/cdnr|amend|isd/i.test(w.name)) ?? wb.worksheets[0];
  if (!sheet) return { rows: [], sheet: '' };
  // Find the header row (it says "GSTIN of supplier") and map columns by their titles (two header rows are merged in GSTR-2B).
  let headerRow = 0;
  const titles = new Map<number, string>();
  sheet.eachRow((row, n) => {
    if (headerRow) return;
    const texts = (row.values as ExcelJS.CellValue[]).map(cellText);
    if (texts.some((t) => /gstin\s*of\s*supplier/i.test(t))) {
      headerRow = n;
      texts.forEach((t, i) => t && titles.set(i, t.toLowerCase()));
      const next = (sheet.getRow(n + 1).values as ExcelJS.CellValue[]).map(cellText);
      next.forEach((t, i) => t && !/^\d/.test(t) && titles.set(i, `${titles.get(i) ?? ''} ${t.toLowerCase()}`.trim()));
    }
  });
  if (!headerRow) return { rows: [], sheet: sheet.name };
  const col = (re: RegExp) => [...titles].find(([, t]) => re.test(t))?.[0];
  const c = {
    gstin: col(/gstin\s*of\s*supplier/),
    name: col(/trade|legal name/),
    no: col(/invoice\s*(number|no)/),
    date: col(/invoice\s*date/),
    value: col(/invoice\s*value/),
    taxable: col(/taxable\s*value/),
    igst: col(/integrated\s*tax/),
    cgst: col(/central\s*tax/),
    sgst: col(/state\/?\s*ut\s*tax|state tax/),
  };
  const rows: Gstr2bRow[] = [];
  sheet.eachRow((row, n) => {
    if (n <= headerRow) return;
    const v = row.values as ExcelJS.CellValue[];
    const get = (i?: number) => (i === undefined ? '' : cellText(v[i]).trim());
    const gstin = get(c.gstin).toUpperCase();
    if (!/^\d{2}[A-Z0-9]{13}$/.test(gstin) || !get(c.no)) return;
    rows.push({ row: n, gstin, name: get(c.name), invoiceNo: get(c.no), invoiceDate: toIsoDate(get(c.date)), invoiceValue: toNum(get(c.value)), taxableValue: toNum(get(c.taxable)), tax: toNum(get(c.igst)) + toNum(get(c.cgst)) + toNum(get(c.sgst)) });
  });
  return { rows, sheet: sheet.name };
}

export interface BookInvoice {
  id: string;
  number: string;
  projectId: string;
  projectCode: string;
  supplierName: string;
  supplierGstin: string | null;
  invoiceNo: string;
  invoiceDate: string | null;
  taxable: number;
  tax: number;
  total: number;
}

export type MatchStatus = 'MATCHED' | 'AMOUNT_DIFFERS' | 'NOT_IN_2B' | 'NOT_IN_BOOKS';

/** Matches GSTR-2B lines with the books by supplier GSTIN and invoice number; tax may differ by up to ₹1. */
export function matchGstr2b(portal: Gstr2bRow[], books: BookInvoice[], tolerance = 1) {
  const key = (gstin: string | null, no: string) => `${(gstin ?? '').toUpperCase()}|${normaliseInvoiceNo(no)}`;
  const byKey = new Map(portal.map((r) => [key(r.gstin, r.invoiceNo), r]));
  const used = new Set<string>();
  const results: Array<{ status: MatchStatus; book?: BookInvoice; portal?: Gstr2bRow; taxDiff?: number }> = [];
  for (const b of books) {
    const k = key(b.supplierGstin, b.invoiceNo);
    const p = b.supplierGstin ? byKey.get(k) : undefined;
    if (!p) {
      results.push({ status: 'NOT_IN_2B', book: b });
      continue;
    }
    used.add(k);
    const taxDiff = Math.round((b.tax - p.tax) * 100) / 100;
    results.push({ status: Math.abs(taxDiff) <= tolerance ? 'MATCHED' : 'AMOUNT_DIFFERS', book: b, portal: p, taxDiff });
  }
  for (const [k, p] of byKey) if (!used.has(k)) results.push({ status: 'NOT_IN_BOOKS', portal: p });
  const sumTax = (s: MatchStatus) => Math.round(results.filter((r) => r.status === s).reduce((a, r) => a + (r.book?.tax ?? r.portal?.tax ?? 0), 0) * 100) / 100;
  return {
    results,
    summary: {
      matched: results.filter((r) => r.status === 'MATCHED').length,
      amountDiffers: results.filter((r) => r.status === 'AMOUNT_DIFFERS').length,
      notIn2b: results.filter((r) => r.status === 'NOT_IN_2B').length,
      notInBooks: results.filter((r) => r.status === 'NOT_IN_BOOKS').length,
      /** Input tax claimed in the books but not (yet) in GSTR-2B: credit at risk. */
      itcAtRisk: sumTax('NOT_IN_2B'),
    },
  };
}
