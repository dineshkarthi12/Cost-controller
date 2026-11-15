import { D, labourNormRate, money, netPoRate, rateAnalysisTotals, rateLineAmount } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { isoDate } from '../lib/dates.js';
import { getOrgSettings } from './settings.js';
import { audit } from './audit.js';
import type { AccessContext } from './access.js';
import { takeoffLinkAllowed } from './takeoff.js';

/** Purchase orders whose prices count as the current buying rate. */
const PRICED_PO_STATUSES = ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];

export interface MaterialRate {
  materialId: string;
  code: string;
  name: string;
  unit: string;
  rate: string | null;
  source: 'PO' | 'QUOTATION' | 'STANDARD' | null;
  reference: string | null;
  date: string | null;
  standardRate: string | null;
}

/**
 * Current rate of each material: the latest approved purchase order (net of discount); the
 * lowest accepted quote of the most recent RFQ when that RFQ is newer than the PO; otherwise the
 * material's standard rate.
 */
export async function currentMaterialRates(db: Db, orgId: string, materialIds?: string[]): Promise<Map<string, MaterialRate>> {
  const where = { orgId, ...(materialIds ? { id: { in: materialIds } } : {}) };
  const mats = await db.material.findMany({ where, select: { id: true, code: true, name: true, unit: true, standardRate: true } });
  const ids = mats.map((m) => m.id);
  const out = new Map<string, MaterialRate>();
  if (!ids.length) return out;
  const poLines = await db.purchaseOrderLine.findMany({
    where: { materialId: { in: ids }, po: { status: { in: PRICED_PO_STATUSES }, project: { orgId } } },
    select: { materialId: true, rate: true, discountPct: true, po: { select: { number: true, orderDate: true, approvedAt: true } } },
    orderBy: [{ po: { orderDate: 'desc' } }, { po: { approvedAt: 'desc' } }],
  });
  const quotes = await db.quotationLine.findMany({
    where: { materialId: { in: ids }, quotation: { technicallyAccepted: true, rfq: { project: { orgId } } } },
    select: { materialId: true, rate: true, quotation: { select: { quotedAt: true, quoteRef: true, rfqId: true, rfq: { select: { number: true } } } } },
    orderBy: [{ quotation: { quotedAt: 'desc' } }, { rate: 'asc' }],
  });
  for (const m of mats) {
    const po = poLines.find((l) => l.materialId === m.id);
    // Quotations: the most recent RFQ for the material, lowest accepted quote in it.
    const latestQ = quotes.find((l) => l.materialId === m.id);
    const q = latestQ ? quotes.filter((l) => l.materialId === m.id && l.quotation.rfqId === latestQ.quotation.rfqId).sort((a, b) => D(a.rate.toString()).cmp(D(b.rate.toString())))[0] : undefined;
    let r: Pick<MaterialRate, 'rate' | 'source' | 'reference' | 'date'> = { rate: null, source: null, reference: null, date: null };
    if (po) r = { rate: netPoRate(po.rate.toString(), po.discountPct.toString()), source: 'PO', reference: po.po.number, date: isoDate(po.po.orderDate) };
    if (q && latestQ && (!po || latestQ.quotation.quotedAt > po.po.orderDate)) r = { rate: D(q.rate.toString()).toFixed(4), source: 'QUOTATION', reference: q.quotation.rfq.number + (q.quotation.quoteRef ? ` / ${q.quotation.quoteRef}` : ''), date: isoDate(latestQ.quotation.quotedAt) };
    if (!r.rate && m.standardRate !== null) r = { rate: D(m.standardRate.toString()).toFixed(4), source: 'STANDARD', reference: 'Material master', date: null };
    out.set(m.id, { materialId: m.id, code: m.code, name: m.name, unit: m.unit, standardRate: m.standardRate?.toString() ?? null, ...r });
  }
  return out;
}

/** Labour cost per unit of each productivity norm at the organisation's mason / helper day rates. */
export async function labourNormRates(db: Db, orgId: string, normIds?: string[]) {
  const s = await getOrgSettings(db, orgId);
  const norms = await db.labourNorm.findMany({ where: { orgId, ...(normIds ? { id: { in: normIds } } : {}) } });
  return new Map(norms.map((n) => [n.id, { id: n.id, code: n.code, name: n.name, unit: n.unit, rate: labourNormRate({ outputPerDay: n.outputPerDay.toString(), masonsPerCrew: n.masonsPerCrew, helpersPerCrew: n.helpersPerCrew }, s), basis: `(${n.masonsPerCrew} mason × ₹${s.masonDayRate} + ${n.helpersPerCrew} helper × ₹${s.helperDayRate}) ÷ ${D(n.outputPerDay.toString()).toString()} ${n.unit}/day` }]));
}

export interface LineIn {
  component: string;
  materialId?: string | null;
  labourNormId?: string | null;
  description: string;
  unit?: string | null;
  coefficient: string;
  wastagePct?: string | null;
  rateSource: 'AUTO' | 'MANUAL';
  rate?: string | null;
}

/** Fills each line's rate (automatic lines from the current material / labour rates) and amount. Errors are per line index. */
export async function priceLines(db: Db, orgId: string, lines: LineIn[]) {
  const mats = await currentMaterialRates(db, orgId, [...new Set(lines.map((l) => l.materialId).filter((x): x is string => !!x))]);
  const norms = await labourNormRates(db, orgId, [...new Set(lines.map((l) => l.labourNormId).filter((x): x is string => !!x))]);
  const errors: Record<string, string[]> = {};
  const priced = lines.map((l, i) => {
    if (l.materialId && !mats.has(l.materialId)) errors[`lines.${i}`] = ['Material not found'];
    if (l.labourNormId && !norms.has(l.labourNormId)) errors[`lines.${i}`] = ['Labour norm not found'];
    let rate = l.rate ?? null;
    if (l.rateSource === 'AUTO') {
      const auto = l.materialId ? mats.get(l.materialId)?.rate : l.labourNormId ? norms.get(l.labourNormId)?.rate : null;
      if (!l.materialId && !l.labourNormId) errors[`lines.${i}`] = ['An automatic rate needs a material or a labour norm'];
      else if (!auto) errors[`lines.${i}`] = ['This material has no PO, quotation or standard rate yet: enter the rate manually'];
      rate = auto ?? rate;
    }
    if (rate === null || rate === undefined || rate === '') errors[`lines.${i}`] ??= ['Enter the rate'];
    const r = D(rate ?? 0).toFixed(4);
    return { ...l, wastagePct: l.wastagePct ?? '0', rate: r, amount: rateLineAmount({ coefficient: l.coefficient, wastagePct: l.wastagePct ?? 0, rate: r }).amount, lineNo: i + 1, rateUpdatedAt: new Date() };
  });
  return { priced, errors };
}

/** Recomputes a BOQ item's analysed rate; a linked item's unit rate follows at tender / planning stage. */
export async function recalcBoqRate(db: Db, boqItemId: string) {
  const item = await db.boqItem.findUnique({ where: { id: boqItemId }, select: { rateFromAnalysis: true, project: { select: { status: true } } } });
  if (!item) return null;
  const lines = await db.rateAnalysisLine.findMany({ where: { boqItemId } });
  if (!lines.length) return db.boqItem.update({ where: { id: boqItemId }, data: { analysedRate: null } });
  const t = rateAnalysisTotals(lines.map((l) => ({ component: l.component, coefficient: l.coefficient.toString(), wastagePct: l.wastagePct.toString(), rate: l.rate.toString() })));
  const data: Record<string, unknown> = { analysedRate: t.total };
  if (item.rateFromAnalysis && takeoffLinkAllowed(item.project.status)) data.unitRate = t.total;
  return db.boqItem.update({ where: { id: boqItemId }, data });
}

export async function recalcTemplateRate(db: Db, templateId: string) {
  const lines = await db.rateTemplateLine.findMany({ where: { templateId } });
  const t = rateAnalysisTotals(lines.map((l) => ({ component: l.component, coefficient: l.coefficient.toString(), wastagePct: l.wastagePct.toString(), rate: l.rate.toString() })));
  return db.rateTemplate.update({ where: { id: templateId }, data: { rate: t.total } });
}

export interface RateChange {
  where: string;
  link: string | null;
  description: string;
  from: string;
  to: string;
}

/**
 * Re-prices automatic lines (material / labour norm) of the rate library and of BOQ items in
 * tender / planning projects, then their totals and linked BOQ unit rates. Live projects keep the
 * rates they were awarded at. Optionally limited to some materials / norms / one project.
 */
export async function refreshRates(db: Db, orgId: string, opts: { materialIds?: string[]; labourNormIds?: string[]; projectId?: string; libraryOnly?: boolean } = {}) {
  const lineFilter = opts.materialIds || opts.labourNormIds ? { OR: [...(opts.materialIds ? [{ materialId: { in: opts.materialIds } }] : []), ...(opts.labourNormIds ? [{ labourNormId: { in: opts.labourNormIds } }] : [])] } : { OR: [{ materialId: { not: null } }, { labourNormId: { not: null } }] };
  const tLines = opts.projectId ? [] : await db.rateTemplateLine.findMany({ where: { rateSource: 'AUTO', template: { orgId }, ...lineFilter }, include: { template: { select: { id: true, code: true, name: true } } } });
  const bLines = opts.libraryOnly
    ? []
    : await db.rateAnalysisLine.findMany({
        where: { rateSource: 'AUTO', boqItem: { project: { orgId, status: { in: ['TENDER', 'PLANNING'] }, ...(opts.projectId ? { id: opts.projectId } : {}) } }, ...lineFilter },
        include: { boqItem: { select: { id: true, itemCode: true, analysedRate: true, project: { select: { id: true, code: true } } } } },
      });
  const all = [...tLines, ...bLines];
  const mats = await currentMaterialRates(db, orgId, [...new Set(all.map((l) => l.materialId).filter((x): x is string => !!x))]);
  const norms = await labourNormRates(db, orgId, [...new Set(all.map((l) => l.labourNormId).filter((x): x is string => !!x))]);
  const rateOf = (l: { materialId: string | null; labourNormId: string | null }) => (l.materialId ? mats.get(l.materialId)?.rate : l.labourNormId ? norms.get(l.labourNormId)?.rate : null) ?? null;
  const changes: RateChange[] = [];
  const touchedTemplates = new Map<string, { code: string; name: string; before: string }>();
  const touchedItems = new Map<string, { label: string; projectId: string; before: string | null }>();
  const now = new Date();
  for (const l of tLines) {
    const r = rateOf(l);
    if (!r || D(r).eq(D(l.rate.toString()))) continue;
    await db.rateTemplateLine.update({ where: { id: l.id }, data: { rate: r, amount: rateLineAmount({ coefficient: l.coefficient.toString(), wastagePct: l.wastagePct.toString(), rate: r }).amount, rateUpdatedAt: now } });
    if (!touchedTemplates.has(l.templateId)) {
      const tpl = await db.rateTemplate.findUniqueOrThrow({ where: { id: l.templateId }, select: { rate: true } });
      touchedTemplates.set(l.templateId, { code: l.template.code, name: l.template.name, before: tpl.rate.toString() });
    }
    changes.push({ where: `Library ${l.template.code}`, link: `/rate-library/${l.templateId}`, description: l.description, from: D(l.rate.toString()).toFixed(2), to: D(r).toFixed(2) });
  }
  for (const l of bLines) {
    const r = rateOf(l);
    if (!r || D(r).eq(D(l.rate.toString()))) continue;
    await db.rateAnalysisLine.update({ where: { id: l.id }, data: { rate: r, amount: rateLineAmount({ coefficient: l.coefficient.toString(), wastagePct: l.wastagePct.toString(), rate: r }).amount, rateUpdatedAt: now } });
    if (!touchedItems.has(l.boqItemId)) touchedItems.set(l.boqItemId, { label: `${l.boqItem.project.code} / ${l.boqItem.itemCode}`, projectId: l.boqItem.project.id, before: l.boqItem.analysedRate?.toString() ?? null });
    changes.push({ where: `${l.boqItem.project.code} / ${l.boqItem.itemCode}`, link: null, description: l.description, from: D(l.rate.toString()).toFixed(2), to: D(r).toFixed(2) });
  }
  const totals: Array<{ where: string; from: string | null; to: string | null; projectId?: string }> = [];
  for (const [id, t] of touchedTemplates) {
    const u = await recalcTemplateRate(db, id);
    totals.push({ where: `Library ${t.code}`, from: money(t.before), to: money(u.rate.toString()) });
  }
  for (const [id, t] of touchedItems) {
    const u = await recalcBoqRate(db, id);
    totals.push({ where: t.label, from: t.before === null ? null : money(t.before), to: u?.analysedRate ? money(u.analysedRate.toString()) : null, projectId: t.projectId });
  }
  return { lines: changes, totals, templates: touchedTemplates.size, boqItems: touchedItems.size };
}

/** Runs a refresh and records what changed (audit). */
export async function refreshAndLog(db: Db, ctx: Pick<AccessContext, 'orgId' | 'user'> | { orgId: string; user?: undefined }, opts: Parameters<typeof refreshRates>[2], reason: string) {
  const r = await refreshRates(db, ctx.orgId, opts);
  if (r.lines.length) {
    const head = r.totals.slice(0, 8).map((t) => `${t.where} ₹${t.from ?? '—'} → ₹${t.to ?? '—'}`).join('; ');
    await audit(db, ctx as never, { action: 'RATES_REFRESHED', entityType: 'rateRefresh', entityId: ctx.orgId, projectId: opts?.projectId ?? null, summary: `${reason}: ${r.lines.length} line(s) re-priced in ${r.templates} library rate(s) and ${r.boqItems} BOQ item(s). ${head}${r.totals.length > 8 ? '…' : ''}`, after: { lines: r.lines.slice(0, 100), totals: r.totals.slice(0, 100) } as never });
  }
  return r;
}

