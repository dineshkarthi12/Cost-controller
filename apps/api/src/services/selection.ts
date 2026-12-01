/**
 * Documents picked in a register (the checkboxes of a list): one PDF of them all on the company letterhead,
 * an Excel sheet of the rows, and a signed link to the PDF that opens without signing in (for WhatsApp).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { RESOURCES, humanize, type FieldDef, type ResourceDef } from '@toprock/shared';
import { prisma } from '../lib/prisma.js';
import { config } from '../config.js';
import { isoDate } from '../lib/dates.js';
import { notFound, validationError } from '../lib/errors.js';
import { getResource } from '../resources/router.js';
import { assertCan, type AccessContext } from './access.js';
import { getBrand } from './brand.js';
import { renderPack, type PackBlock } from './pdf.js';
import { recordBlocks } from './dailyPack.js';
import { toXlsx } from './exporter.js';
import type { ColType, ReportResult } from './reports.js';

export const MAX_SELECTION = 100;

export function selectionDef(key: string): ResourceDef {
  const def = (RESOURCES as Record<string, ResourceDef>)[key];
  if (!def || !def.projectScoped) throw notFound('Register');
  return def;
}

export function parseIds(v: unknown): string[] {
  const ids = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean))];
  if (!ids.length) throw validationError('Choose at least one document');
  if (ids.length > MAX_SELECTION) throw validationError(`Choose at most ${MAX_SELECTION} documents at a time`);
  return ids;
}

/** The records, each checked as if opened on its own (permission, project, confidentiality); in the order picked. */
export async function loadSelection(ctx: AccessContext, projectId: string, def: ResourceDef, ids: string[]) {
  assertCan(ctx, `${def.area}.view`, projectId);
  const scope = { orgId: ctx.orgId, projectId };
  const out: any[] = [];
  for (const id of ids) out.push(await getResource(ctx, def, scope, id));
  return out;
}

const titleOf = (def: ResourceDef, r: any) => {
  const t = r.number ?? r[def.titleField];
  return (t instanceof Date ? isoDate(t)! : String(t ?? '')).slice(0, 120);
};

/** One PDF: a list of the documents, then each with its details and lines. */
export async function selectionPdf(orgId: string, projectId: string, def: ResourceDef, records: any[]) {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true, isDemo: true } });
  const headMoney = def.fields.find((f) => f.name === 'total' && f.list) ?? def.fields.find((f) => f.type === 'money' && f.list);
  const blocks: PackBlock[] = [
    {
      kind: 'table',
      title: `${def.plural} in this file (${records.length})`,
      columns: [{ key: 'n', label: 'No. / title', width: 2 }, { key: 's', label: 'Status', width: 1.2 }, ...(headMoney ? [{ key: 'm', label: headMoney.label, width: 1.4, align: 'right' as const }] : [])],
      rows: records.map((r) => ({ n: titleOf(def, r), s: r.status ? humanize(String(r.status)) : '', m: headMoney && r[headMoney.name] !== null && r[headMoney.name] !== undefined ? `Rs ${Number(r[headMoney.name]).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '' })),
    },
  ];
  if (project.isDemo) blocks.unshift({ kind: 'text', text: 'DEMO DATA: sample figures, not real project records.' });
  for (const [i, r] of records.entries()) {
    const doc = { projectId, projectName: project.name, entityType: def.model, type: def.label, id: r.id, title: titleOf(def, r), status: r.status ?? null, actions: [], link: null };
    const b = await recordBlocks(orgId, doc);
    // Each document starts on its own page, headed by its number and status.
    const head = b[0]?.kind === 'h2' ? b.shift()! : null;
    blocks.push({ kind: 'h1', text: head && head.kind === 'h2' ? head.text : `${def.label} ${doc.title}`, pageBreak: i > 0 || records.length > 1 }, ...b);
  }
  const pdf = await renderPack({ brand: await getBrand(prisma, orgId), title: `${def.plural}`, subtitle: `${project.code} · ${project.name}`, blocks });
  return { pdf, fileName: `${project.code}-${def.key}-${records.length === 1 ? titleOf(def, records[0]).replace(/[^\w.-]+/g, '-') : `${records.length}-documents`}.pdf` };
}

const COL: Partial<Record<FieldDef['type'], ColType>> = { money: 'money', decimal: 'qty', int: 'int', percent: 'pct', date: 'date', datetime: 'date' };
function cellValue(f: FieldDef, r: any): unknown {
  const v = r[f.name];
  if (f.type === 'ref') return r._labels?.[f.name] ?? '';
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return isoDate(v);
  if (f.type === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object' && typeof v.toString === 'function') return v.toString();
  return v;
}

/** The rows as an Excel sheet with the register's list columns and totals of the money columns. */
export async function selectionXlsx(orgId: string, projectId: string, def: ResourceDef, records: any[], userName: string) {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true, isDemo: true } });
  const fields = def.fields.filter((f) => f.list && f.type !== 'lines');
  const result: ReportResult = {
    columns: fields.map((f) => ({ key: f.name, label: f.label, type: f.name === 'status' ? 'status' : COL[f.type] ?? 'text' })),
    rows: records.map((r) => Object.fromEntries(fields.map((f) => [f.name, cellValue(f, r)]))),
  };
  const money = fields.filter((f) => f.type === 'money');
  if (money.length) result.totals = { [fields[0].name]: 'TOTAL', ...Object.fromEntries(money.map((f) => [f.name, records.reduce((a, r) => a + Number(r[f.name] ?? 0), 0).toFixed(2)])) };
  const meta: Array<[string, string]> = [['Project', `${project.code} — ${project.name}`], ['Documents', String(records.length)], ['Generated by', userName], ['Generated at', new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC']];
  if (project.isDemo) meta.push(['Data', 'DEMO DATA — not real project figures']);
  const xlsx = await toXlsx(def.plural, meta, result, await getBrand(prisma, orgId));
  return { xlsx, fileName: `${project.code}-${def.key}-${records.length}-selected.xlsx` };
}

/* ------------------------------------------------------------- link that opens without a login */

const secret = () => process.env.LINK_SECRET || config.cronSecret || createHmac('sha256', 'toprock-pack').update(config.databaseUrl || 'dev').digest('hex');
const sign = (payload: string) => createHmac('sha256', secret()).update(`docs:${payload}`).digest('base64url');

/** A link to the PDF of these documents, valid for 7 days, for people outside the app (supplier, client, MD). */
export function selectionLink(orgId: string, projectId: string, key: string, ids: string[], userId: string, days = 7) {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  const payload = Buffer.from(JSON.stringify({ o: orgId, p: projectId, k: key, i: ids, u: userId, e: exp })).toString('base64url');
  return `${config.appBaseUrl}/api/public/docs/${payload}.${sign(payload)}`;
}

export function readSelectionToken(token: string): { orgId: string; projectId: string; key: string; ids: string[]; userId: string } | null {
  const [payload, sig] = token.replace(/\.pdf$/, '').split('.');
  if (!payload || !sig) return null;
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof p.e !== 'number' || p.e < Date.now() / 1000) return null;
    return { orgId: String(p.o), projectId: String(p.p), key: String(p.k), ids: (p.i as unknown[]).map(String), userId: String(p.u) };
  } catch {
    return null;
  }
}

/** Short WhatsApp / email text: what is in the file and the link. */
export function selectionMessage(company: string, project: { code: string; name: string }, def: ResourceDef, records: any[], link: string, note?: string) {
  const lines = [`*${company}*`, `${project.code} · ${project.name}`, '', `${def.plural} (${records.length}):`, ...records.slice(0, 20).map((r) => `• ${titleOf(def, r)}${r.status ? ` (${humanize(String(r.status)).toLowerCase()})` : ''}`)];
  if (records.length > 20) lines.push(`• … and ${records.length - 20} more`);
  if (note?.trim()) lines.push('', note.trim());
  lines.push('', `PDF: ${link}`);
  return lines.join('\n');
}
