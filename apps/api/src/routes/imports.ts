import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { D, COST_CATEGORIES, validateGstin } from '@toprock/shared';
import { prisma, transaction } from '../lib/prisma.js';
import { config } from '../config.js';
import { param, parseBody } from '../lib/http.js';
import { businessRule, conflict, notFound, validationError } from '../lib/errors.js';
import { today } from '../lib/dates.js';
import { ctxOf } from '../middleware/auth.js';
import { accessibleProjectIds, assertCan, type AccessContext } from '../services/access.js';
import { audit } from '../services/audit.js';
import { postStock } from '../services/stock.js';
import { detectAllowedType } from '../services/storage.js';
import { toCsv } from '../services/exporter.js';
import { readStructuredBoq } from '../services/boqExcelReader.js';
import { readLinesFromExcel } from '../services/linesExcelReader.js';
import { getResource } from '@toprock/shared';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
export const importsRouter = Router();

type Kind = 'BOQ' | 'COST_CODES' | 'MATERIALS' | 'SUPPLIERS' | 'OPENING_STOCK';
interface FieldSpec {
  key: string;
  label: string;
  required?: boolean;
  type?: 'number' | 'text';
  aliases?: string[];
}

const num = (key: string, label: string, required = false, aliases: string[] = []): FieldSpec => ({ key, label, required, type: 'number', aliases });
const txt = (key: string, label: string, required = false, aliases: string[] = []): FieldSpec => ({ key, label, required, type: 'text', aliases });

export const IMPORT_SPECS: Record<Kind, { title: string; projectScoped: boolean; permission: string; fields: FieldSpec[] }> = {
  BOQ: {
    title: 'BOQ items',
    projectScoped: true,
    permission: 'boq.manage',
    fields: [txt('itemCode', 'Item code', true, ['item', 'item no', 'code', 'sl no']), txt('description', 'Description', true, ['desc', 'item description']), txt('unit', 'Unit', true, ['uom']), num('contractQty', 'Contract qty', true, ['qty', 'quantity']), num('unitRate', 'Unit rate', true, ['rate']), num('estimatedQty', 'Estimated qty'), txt('section', 'Section', false, ['work package', 'package']), txt('boqRef', 'BOQ ref'), txt('costCode', 'Cost code'), txt('drawingRef', 'Drawing ref'), txt('specification', 'Specification', false, ['spec']), txt('remarks', 'Remarks')],
  },
  COST_CODES: {
    title: 'Cost codes & budget',
    projectScoped: true,
    permission: 'costcode.manage',
    fields: [txt('code', 'Cost code', true, ['code']), txt('name', 'Name', true, ['description']), txt('category', 'Category', true), txt('wbsCode', 'WBS code'), txt('wbsName', 'WBS name'), num('originalBudget', 'Original budget', false, ['budget'])],
  },
  MATERIALS: {
    title: 'Material master',
    projectScoped: false,
    permission: 'material.manage',
    fields: [txt('code', 'Code', true), txt('name', 'Name', true, ['material', 'description']), txt('category', 'Category', true), txt('unit', 'Unit', true, ['uom']), txt('specification', 'Specification'), num('reorderLevel', 'Reorder level'), num('standardRate', 'Standard rate', false, ['rate'])],
  },
  SUPPLIERS: {
    title: 'Suppliers & contractors',
    projectScoped: false,
    permission: 'material.manage',
    // Code and roles may be left out: codes are generated (SUP-0001…) and the role defaults to Supplier
    // (or follows "SUPPLIERS" / "CONTRACTORS" heading rows in the sheet).
    fields: [
      txt('code', 'Code', false, ['vendor code', 'supplier code', 'party code', 'vendor id', 'supplier id', 'contractor code']),
      txt('name', 'Name', true, ['name of supplier', 'supplier name', 'name of the supplier', 'vendor name', 'name of vendor', 'name of the vendor', 'company name', 'name of company', 'name of the company', 'firm name', 'name of firm', 'name of the firm', 'party name', 'name of party', 'contractor name', 'name of contractor', 'name of the contractor', 'agency name', 'name of agency', 'name of supplier contractor', 'supplier contractor name', 'name of the supplier contractor', 'supplier contractor', 'supplier', 'vendor', 'contractor', 'company', 'firm', 'agency', 'party']),
      txt('kinds', 'Roles (comma separated)', false, ['type', 'role', 'roles', 'vendor type', 'party type', 'supplier type', 'type of vendor', 'type of party', 'classification']),
      txt('contactName', 'Contact', false, ['contact person', 'contact name', 'person', 'concerned person', 'name of contact person', 'contact person name', 'representative', 'spoc', 'poc', 'owner', 'proprietor']),
      txt('email', 'Email', false, ['e mail', 'email id', 'e mail id', 'mail id', 'mail', 'email address']),
      txt('phone', 'Phone', false, ['mobile', 'mobile no', 'mobile number', 'contact no', 'contact number', 'phone no', 'phone number', 'cell', 'cell no', 'whatsapp', 'whatsapp no', 'tel', 'telephone', 'mob', 'mob no', 'contact details', 'ph no']),
      txt('taxId', 'Tax ID', false, ['gstin', 'gst', 'gst no', 'gst number', 'gstin no', 'gstin number', 'gst reg no', 'gst registration no', 'gstn']),
      txt('address', 'Address', false, ['location', 'city', 'place', 'office address', 'address location']),
      num('paymentTermsDays', 'Payment terms (days)', false, ['payment terms', 'credit days', 'credit period', 'credit period days', 'payment days', 'credit']),
      txt('supplies', 'Supplies / trade (comma separated)', false, ['supplies', 'trade', 'category', 'scope', 'scope of work', 'material', 'materials', 'nature of work', 'work', 'work type', 'type of work', 'items', 'item', 'services', 'service', 'product', 'products', 'specialisation', 'specialization', 'supply', 'package']),
    ],
  },
  OPENING_STOCK: {
    title: 'Opening stock',
    projectScoped: true,
    permission: 'stock.manage',
    fields: [txt('storeCode', 'Store code', true, ['store']), txt('materialCode', 'Material code', true, ['material']), num('qty', 'Quantity', true, ['qty']), num('unitCost', 'Unit cost', true, ['rate', 'cost']), txt('batchNo', 'Batch')],
  },
};

function norm(s: string | undefined | null) {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function autoMap(headers: string[], fields: FieldSpec[]): Record<string, number> {
  const map: Record<string, number> = {};
  const used = new Set<number>();
  for (const f of fields) {
    const candidates = [f.key, f.label, ...(f.aliases ?? [])].map(norm);
    const idx = headers.findIndex((h, i) => !used.has(i) && candidates.includes(norm(h)));
    if (idx >= 0) {
      map[f.key] = idx;
      used.add(idx);
    }
  }
  return map;
}

/**
 * The header row: lists often start with a title, the project name or a blank row, so the row among the
 * first 20 whose cells name the most fields is taken (the first row when none does).
 */
function findHeaderRow(table: string[][], fields: FieldSpec[]): number {
  let best = 0;
  let bestScore = 0;
  for (let i = 0; i < Math.min(20, table.length); i++) {
    const score = Object.keys(autoMap(table[i], fields)).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

/** "Sub-contractor", "Labour contractor", "Vendor", "Dealer" … → the party roles used by the app. */
export function readRoles(text: string): string[] {
  const t = text.toLowerCase();
  const out = new Set<string>();
  if (/contractor|sub ?con|subcon|labou?r|work ?order|applicator|installer|fabricator/.test(t)) out.add('SUBCONTRACTOR');
  if (/supplier|vendor|dealer|distributor|manufacturer|trader|stockist|supply|seller|agency|agencies/.test(t)) out.add('SUPPLIER');
  if (/client|owner|employer/.test(t)) out.add('CLIENT');
  if (/consultant|architect|pmc|designer|structural engineer/.test(t)) out.add('CONSULTANT');
  for (const k of ['CLIENT', 'CONSULTANT', 'SUPPLIER', 'SUBCONTRACTOR']) if (t.toUpperCase().split(/[^A-Z]+/).includes(k)) out.add(k);
  return [...out];
}

export async function readTable(file: Express.Multer.File): Promise<string[][]> {
  const type = detectAllowedType(file.buffer, file.mimetype, file.originalname);
  const wb = new ExcelJS.Workbook();
  if (type === 'text/csv' || type === 'text/plain') {
    const { Readable } = await import('node:stream');
    await wb.csv.read(Readable.from(file.buffer.toString('utf8')));
  } else if (type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    await wb.xlsx.load(file.buffer as never);
  } else throw validationError(/\.xls$/i.test(file.originalname) ? 'Old .xls files cannot be read. Open the file in Excel and save it as .xlsx (Excel Workbook).' : 'Upload an Excel (.xlsx) or .csv file');
  const ws = wb.worksheets[0];
  if (!ws) throw validationError('The file has no worksheet');
  const rows: string[][] = [];
  // Empty rows are kept (as empty) so row numbers match the Excel sheet; they are skipped later.
  ws.eachRow({ includeEmpty: true }, (row) => {
    // Array.from fills the holes ExcelJS leaves for empty cells, so every column has a value.
    const vals = Array.from(row.values as unknown[]).slice(1).map((v) => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'object' && v !== null && 'result' in v) return String((v as { result: unknown }).result ?? '');
      if (typeof v === 'object' && v !== null && 'text' in v) return String((v as { text: unknown }).text ?? '');
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      return String(v).trim();
    });
    rows.push(vals);
  });
  if (rows.length > 5001) throw validationError('Imports are limited to 5,000 rows per file');
  return rows;
}

interface PreviewRow {
  row: number;
  values: Record<string, string>;
  errors: string[];
  action: 'CREATE' | 'SKIP';
}

async function validateRows(ctx: AccessContext, kind: Kind, projectId: string | null, rows: Record<string, string>[]): Promise<PreviewRow[]> {
  const spec = IMPORT_SPECS[kind];
  const out: PreviewRow[] = rows.map((values, i) => {
    const errors: string[] = [];
    for (const f of spec.fields) {
      const v = values[f.key] ?? '';
      if (f.required && !v) errors.push(`${f.label} is required`);
      if (f.type === 'number' && v) {
        // "30 days", "₹ 1,250.50" → the number.
        const m = /^[^\d-]*(-?\d[\d,]*(\.\d+)?)\s*[a-z.%]*\s*$/i.exec(v.trim());
        if (m) values[f.key] = m[1].replace(/,/g, '');
        else errors.push(`${f.label} must be a number`);
      }
    }
    return { row: i + 2, values, errors, action: 'CREATE' };
  });
  const seen = new Set<string>();
  const keyOf = (v: Record<string, string>) => (kind === 'BOQ' ? v.itemCode : kind === 'OPENING_STOCK' ? `${v.storeCode}|${v.materialCode}` : v.code)?.toUpperCase();
  for (const r of out) {
    const k = keyOf(r.values);
    if (k && seen.has(k)) r.errors.push('Duplicate row in file');
    if (k) seen.add(k);
  }
  if (kind === 'BOQ') {
    const existing = new Set((await prisma.boqItem.findMany({ where: { projectId: projectId! }, select: { itemCode: true } })).map((x) => x.itemCode.toUpperCase()));
    const codes = new Set((await prisma.costCode.findMany({ where: { projectId: projectId! }, select: { code: true } })).map((x) => x.code));
    for (const r of out) {
      if (existing.has(r.values.itemCode?.toUpperCase())) r.errors.push('Item code already exists in this project');
      if (r.values.costCode && !codes.has(r.values.costCode)) r.errors.push(`Unknown cost code ${r.values.costCode}`);
      if (r.values.unitRate && D(r.values.unitRate).isNeg()) r.errors.push('Rate cannot be negative');
    }
  }
  if (kind === 'COST_CODES') {
    const existing = new Set((await prisma.costCode.findMany({ where: { projectId: projectId! }, select: { code: true } })).map((x) => x.code.toUpperCase()));
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId! } });
    for (const r of out) {
      if (existing.has(r.values.code?.toUpperCase())) r.errors.push('Cost code already exists');
      if (r.values.category && !(COST_CATEGORIES as readonly string[]).includes(r.values.category.toUpperCase())) r.errors.push(`Category must be one of ${COST_CATEGORIES.join(', ')}`);
      if (r.values.originalBudget && project.budgetBaselinedAt) r.errors.push('Budget is baselined — import cost codes without budget, then use a budget revision');
    }
  }
  if (kind === 'MATERIALS' || kind === 'SUPPLIERS') {
    const existing = new Set(
      (kind === 'MATERIALS' ? await prisma.material.findMany({ where: { orgId: ctx.orgId }, select: { code: true } }) : await prisma.party.findMany({ where: { orgId: ctx.orgId }, select: { code: true } })).map((x) => x.code.toUpperCase()),
    );
    const uoms = new Set((await prisma.uom.findMany({ where: { orgId: ctx.orgId } })).map((u) => u.code));
    const generated = new Set<string>();
    for (const r of out) {
      if (kind === 'SUPPLIERS') {
        const raw = r.values.kinds ?? '';
        const roles = raw ? readRoles(raw) : [r.values._sectionRole || 'SUPPLIER'];
        if (raw && !roles.length) r.errors.push(`Role “${raw}” not understood: use Supplier, Subcontractor, Client or Consultant`);
        r.values.kinds = roles.join(',');
        if (r.values.email) {
          // Lists often hold two addresses or extra text: keep the first address.
          const e = /[^\s,;/<>()]+@[^\s,;/<>()]+\.[a-z]{2,}/i.exec(r.values.email);
          if (e) r.values.email = e[0];
          else r.errors.push('Invalid email');
        }
        if (r.values.taxId) {
          const g = validateGstin(r.values.taxId);
          if (g.ok) r.values.taxId = g.gstin;
          else r.errors.push(`GSTIN ${g.gstin}: ${g.error}`);
        }
        if (!r.values.code) {
          const prefix = roles[0] === 'SUBCONTRACTOR' ? 'SUB' : roles[0] === 'CLIENT' ? 'CLI' : roles[0] === 'CONSULTANT' ? 'CON' : 'SUP';
          let n = 1;
          while (existing.has(`${prefix}-${String(n).padStart(4, '0')}`) || generated.has(`${prefix}-${String(n).padStart(4, '0')}`)) n++;
          r.values.code = `${prefix}-${String(n).padStart(4, '0')}`;
          generated.add(r.values.code);
        }
        delete r.values._sectionRole;
      }
      if (existing.has(r.values.code?.toUpperCase())) r.errors.push('Code already exists (duplicate)');
      if (kind === 'MATERIALS' && r.values.unit && !uoms.has(r.values.unit)) r.errors.push(`Unknown unit ${r.values.unit}`);
    }
  }
  if (kind === 'OPENING_STOCK') {
    const stores = new Map((await prisma.store.findMany({ where: { projectId: projectId! } })).map((s) => [s.code, s.id]));
    const mats = new Map((await prisma.material.findMany({ where: { orgId: ctx.orgId } })).map((m) => [m.code, m.id]));
    const existing = await prisma.stockTransaction.findMany({ where: { projectId: projectId!, type: 'OPENING' }, select: { storeId: true, materialId: true } });
    for (const r of out) {
      const sid = stores.get(r.values.storeCode);
      const mid = mats.get(r.values.materialCode);
      if (!sid) r.errors.push(`Unknown store ${r.values.storeCode}`);
      if (!mid) r.errors.push(`Unknown material ${r.values.materialCode}`);
      if (sid && mid && existing.some((e) => e.storeId === sid && e.materialId === mid)) r.errors.push('Opening stock already posted for this store/material');
      if (r.values.qty && D(r.values.qty).lte(0)) r.errors.push('Quantity must be positive');
    }
  }
  for (const r of out) r.action = r.errors.length ? 'SKIP' : 'CREATE';
  return out;
}

async function checkAccess(ctx: AccessContext, kind: Kind, projectId: string | null) {
  assertCan(ctx, 'import.manage', projectId);
  const spec = IMPORT_SPECS[kind];
  if (spec.projectScoped) {
    if (!projectId) throw validationError('Select a project');
    const ids = await accessibleProjectIds(prisma, ctx);
    if (!ids.includes(projectId)) throw notFound('Project');
  }
  assertCan(ctx, spec.permission, projectId);
}

/**
 * Reads the lines of a form (MR, PR, PO, GRN…) from an Excel or CSV file. Nothing is saved: every row
 * comes back in the file's order for the user to check in the form.
 */
importsRouter.post('/lines', upload.single('file'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = parseBody(z.object({ resource: z.string().max(60), field: z.string().max(60).default('lines'), projectId: z.string().max(60).optional() }), req.body ?? {});
  const def = getResource(body.resource);
  const f = def?.fields.find((x) => x.name === body.field && x.type === 'lines');
  if (!def || !f) throw notFound('Form');
  const projectId = def.projectScoped ? (body.projectId ?? null) : null;
  if (def.projectScoped) {
    if (!projectId || !(await accessibleProjectIds(prisma, ctx)).includes(projectId)) throw notFound('Project');
  }
  assertCan(ctx, `${def.area}.manage`, projectId);
  if (!req.file) throw validationError('Choose an Excel file');
  res.json(await readLinesFromExcel(prisma, { buf: req.file.buffer, fileName: req.file.originalname, fields: f.lines ?? [], orgId: ctx.orgId, projectId }));
});

importsRouter.get('/specs', (_req, res) => {
  res.json(Object.entries(IMPORT_SPECS).map(([kind, s]) => ({ kind, ...s })));
});

importsRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const jobs = await prisma.importJob.findMany({ where: { orgId: ctx.orgId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, kind: true, fileName: true, status: true, summary: true, createdAt: true, committedAt: true, projectId: true } });
  res.json(jobs);
});

/** Step 1 — upload & preview. Nothing is written to business tables. */
importsRouter.post('/preview', upload.single('file'), async (req, res) => {
  const ctx = ctxOf(req);
  const body = parseBody(z.object({ kind: z.enum(['BOQ', 'COST_CODES', 'MATERIALS', 'SUPPLIERS', 'OPENING_STOCK']), projectId: z.string().optional(), mapping: z.string().optional() }), req.body);
  const projectId = IMPORT_SPECS[body.kind].projectScoped ? (body.projectId ?? null) : null;
  await checkAccess(ctx, body.kind, projectId);
  if (!req.file) throw validationError('Choose a file');
  // Estimator-style BOQs (sections, item headings, a/b/c lines, section totals) are flattened first.
  const notes: string[] = [];
  let totals: { fileTotal: number | null; importedTotal: number } | null = null;
  let table: string[][] | null = null;
  if (body.kind === 'BOQ' && !body.mapping && detectAllowedType(req.file.buffer, req.file.mimetype, req.file.originalname) === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    const boq = await readStructuredBoq(req.file.buffer);
    if (boq) {
      table = [['Item code', 'Description', 'Unit', 'Contract qty', 'Unit rate', 'Section', 'Specification', 'Remarks'], ...boq.items.map((i) => [i.itemCode, i.description, i.unit, String(i.qty), String(i.rate), i.section ?? '', i.specification ?? '', i.remarks ?? ''])];
      totals = { fileTotal: boq.fileTotal, importedTotal: boq.importedTotal };
      notes.push(`Read sheet “${boq.sheet}”: ${boq.sections} sections, ${boq.items.length} priced items. Item headings are kept as the specification; lines a, b, c… become items such as 1.01.a.`);
      if (boq.fileTotal !== null && Math.abs(boq.fileTotal - boq.importedTotal) <= 1) notes.push(`Total ${boq.importedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} matches the section totals in the file.`);
      notes.push(...boq.warnings);
    }
  }
  table ??= await readTable(req.file);
  const spec = IMPORT_SPECS[body.kind];
  const headerAt = findHeaderRow(table, spec.fields);
  if (headerAt > 0) notes.push(`Column names read from row ${headerAt + 1}; the ${headerAt === 1 ? 'row' : `${headerAt} rows`} above (title) skipped.`);
  if (table.length < headerAt + 2) throw validationError('The file needs a header row and at least one data row');
  const headers = table[headerAt];
  const mapping: Record<string, number> = body.mapping ? JSON.parse(body.mapping) : autoMap(headers, spec.fields);
  const missing = spec.fields.filter((f) => f.required && mapping[f.key] === undefined);
  // Each record keeps its row number in the file (_row) for the preview and the error report.
  let records = table
    .slice(headerAt + 1)
    .map((r, i): Record<string, string> => ({ ...Object.fromEntries(spec.fields.map((f) => [f.key, mapping[f.key] !== undefined ? (r[mapping[f.key]] ?? '').trim() : ''])), _row: String(i + headerAt + 2) }))
    .filter((v) => Object.entries(v).some(([k, x]) => k !== '_row' && x));
  if (body.kind === 'SUPPLIERS' && !missing.length) {
    // Heading rows such as "SUPPLIERS" or "SUB-CONTRACTORS" set the role of the rows below them; total rows are dropped.
    let sectionRole = '';
    const headings: string[] = [];
    // A heading names a group in capitals ("SUPPLIERS", "SUB-CONTRACTORS", "LIST OF VENDORS") and has nothing else on its row.
    // A company named "Sri Balaji Suppliers" with its details filled in is never a heading.
    const isHeading = (v: Record<string, string>) => {
      const others = Object.entries(v).filter(([k, x]) => !['name', 'code', '_row'].includes(k) && x).length;
      const letters = v.name.replace(/[^a-z]/gi, '');
      const shouty = letters.length > 0 && letters === letters.toUpperCase();
      return !others && !v.code && v.name.split(/\s+/).length <= 6 && shouty && /\b(suppliers|vendors|(sub[\s-]*)?contractors|consultants|clients|supplier|vendor|contractor)\b/i.test(v.name);
    };
    records = records.filter((v) => {
      if (isHeading(v)) {
        sectionRole = readRoles(v.name)[0] ?? sectionRole;
        headings.push(v.name);
        return false;
      }
      if (/^(grand )?total\b/i.test(v.name)) return false;
      if (sectionRole) v._sectionRole = sectionRole;
      return true;
    });
    if (headings.length) notes.push(`Heading rows used to set the role of the rows below them: ${headings.slice(0, 8).join(', ')}.`);
    if (mapping.code === undefined) notes.push('No code column: codes are generated (SUP-0001, SUB-0001…).');
    if (mapping.kinds === undefined && !headings.length) notes.push('No role column: everyone is imported as a Supplier. Add a “Type” column (Supplier / Contractor) to set roles.');
  }
  const rowNos = records.map((v) => Number(v._row));
  for (const v of records) delete v._row;
  const rows = missing.length ? records.map((values, i) => ({ row: rowNos[i], values, errors: [`Map required columns: ${missing.map((m) => m.label).join(', ')}`], action: 'SKIP' as const })) : (await validateRows(ctx, body.kind, projectId, records)).map((r, i) => ({ ...r, row: rowNos[i] }));
  const summary = { total: rows.length, valid: rows.filter((r) => r.action === 'CREATE').length, invalid: rows.filter((r) => r.action === 'SKIP').length, headers, missingRequired: missing.map((m) => m.key), notes, ...(totals ?? {}) };
  const job = await prisma.importJob.create({ data: { orgId: ctx.orgId, projectId, kind: body.kind, fileName: req.file.originalname.slice(0, 200), mapping, rows: rows as never, summary, createdById: ctx.user.id } });
  res.status(201).json({ id: job.id, summary, mapping, fields: spec.fields, rows: rows.slice(0, 5000) });
});

importsRouter.get('/:id/errors.csv', async (req, res) => {
  const ctx = ctxOf(req);
  const job = await prisma.importJob.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId } });
  if (!job) throw notFound('Import');
  const rows = (job.rows as unknown as PreviewRow[]).filter((r) => r.errors.length);
  const spec = IMPORT_SPECS[job.kind as Kind];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="import-errors-${job.id}.csv"`);
  res.send(toCsv({ columns: [{ key: 'row', label: 'Row' }, ...spec.fields.map((f) => ({ key: f.key, label: f.label })), { key: 'errors', label: 'Errors' }], rows: rows.map((r) => ({ row: r.row, ...r.values, errors: r.errors.join('; ') })) }));
});

/** Step 2 — commit valid rows in one transaction after re-validation. */
importsRouter.post('/:id/commit', async (req, res) => {
  const ctx = ctxOf(req);
  const { skipInvalid } = parseBody(z.object({ skipInvalid: z.boolean().default(false) }), req.body);
  const job = await prisma.importJob.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId } });
  if (!job) throw notFound('Import');
  if (job.status !== 'PREVIEW') throw conflict('This import has already been processed');
  const kind = job.kind as Kind;
  await checkAccess(ctx, kind, job.projectId);
  const fresh = await validateRows(ctx, kind, job.projectId, (job.rows as unknown as PreviewRow[]).map((r) => r.values));
  const invalid = fresh.filter((r) => r.action === 'SKIP');
  if (invalid.length && !skipInvalid) throw businessRule(`${invalid.length} row(s) have errors. Fix them or confirm skipping invalid rows.`);
  const valid = fresh.filter((r) => r.action === 'CREATE');
  if (!valid.length) throw businessRule('No valid rows to import');
  const projectId = job.projectId;
  await transaction(async (tx) => {
    if (kind === 'BOQ') {
      const codes = new Map((await tx.costCode.findMany({ where: { projectId: projectId! } })).map((c) => [c.code, c.id]));
      await tx.boqItem.createMany({ data: valid.map(({ values: v }) => ({ projectId: projectId!, itemCode: v.itemCode, description: v.description, unit: v.unit, contractQty: v.contractQty, estimatedQty: v.estimatedQty || v.contractQty, unitRate: v.unitRate, section: v.section || null, boqRef: v.boqRef || null, costCodeId: v.costCode ? codes.get(v.costCode) ?? null : null, drawingRef: v.drawingRef || null, specification: v.specification || null, remarks: v.remarks || null })) });
    } else if (kind === 'COST_CODES') {
      for (const { values: v } of valid) {
        let wbsId: string | null = null;
        if (v.wbsCode) {
          const w = await tx.wbsNode.upsert({ where: { projectId_code: { projectId: projectId!, code: v.wbsCode } }, create: { projectId: projectId!, code: v.wbsCode, name: v.wbsName || v.wbsCode }, update: {} });
          wbsId = w.id;
        }
        const cc = await tx.costCode.create({ data: { projectId: projectId!, code: v.code, name: v.name, category: v.category.toUpperCase(), wbsNodeId: wbsId } });
        await tx.budgetLine.create({ data: { projectId: projectId!, costCodeId: cc.id, originalAmount: v.originalBudget || '0' } });
      }
    } else if (kind === 'MATERIALS') {
      await tx.material.createMany({ data: valid.map(({ values: v }) => ({ orgId: ctx.orgId, code: v.code, name: v.name, category: v.category, unit: v.unit, specification: v.specification || null, reorderLevel: v.reorderLevel || null, standardRate: v.standardRate || null })) });
    } else if (kind === 'SUPPLIERS') {
      await tx.party.createMany({ data: valid.map(({ values: v }) => ({ orgId: ctx.orgId, code: v.code, name: v.name, kinds: v.kinds.split(',').map((k) => k.trim().toUpperCase()).filter(Boolean), contactName: v.contactName || null, email: v.email || null, phone: v.phone || null, taxId: v.taxId || null, address: v.address || null, paymentTermsDays: v.paymentTermsDays ? Number(v.paymentTermsDays) : null, supplies: [...new Set((v.supplies ?? '').split(',').map((x: string) => x.trim()).filter(Boolean))] })) });
    } else if (kind === 'OPENING_STOCK') {
      const stores = new Map((await tx.store.findMany({ where: { projectId: projectId! } })).map((s) => [s.code, s.id]));
      const mats = new Map((await tx.material.findMany({ where: { orgId: ctx.orgId } })).map((m) => [m.code, m.id]));
      for (const { values: v } of valid) {
        await postStock(tx, { projectId: projectId!, storeId: stores.get(v.storeCode)!, materialId: mats.get(v.materialCode)!, date: today(), type: 'OPENING', qty: v.qty, unitCost: v.unitCost, batchNo: v.batchNo || null, refType: 'IMPORT', refId: job.id, reason: `Imported from ${job.fileName}`, createdById: ctx.user.id });
      }
    }
    await tx.importJob.update({ where: { id: job.id }, data: { status: 'COMMITTED', committedAt: new Date(), summary: { ...(job.summary as object), imported: valid.length, skipped: invalid.length } } });
    await audit(tx, ctx, { action: 'IMPORT_COMMITTED', entityType: 'importJob', entityId: job.id, projectId, summary: `${IMPORT_SPECS[kind].title}: ${valid.length} imported, ${invalid.length} skipped (${job.fileName})` });
  });
  res.json({ imported: valid.length, skipped: invalid.length });
});

importsRouter.post('/:id/cancel', async (req, res) => {
  const ctx = ctxOf(req);
  const job = await prisma.importJob.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId, status: 'PREVIEW' } });
  if (!job) throw notFound('Import');
  await prisma.importJob.update({ where: { id: job.id }, data: { status: 'CANCELLED' } });
  res.json({ ok: true });
});
