import { D, computeEstimate, markupFactor, money, type EstimateMarkups, type EstimateResult, type WhatIf } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { notFound } from '../lib/errors.js';
import type { AccessContext } from './access.js';
import { audit } from './audit.js';

export function projectMarkups(p: { estimateOverheadPct: unknown; estimateContingencyPct: unknown; estimateProfitPct: unknown }): EstimateMarkups {
  return { overheadPct: String(p.estimateOverheadPct), contingencyPct: String(p.estimateContingencyPct), profitPct: String(p.estimateProfitPct) };
}

/** Active BOQ items with their rate analysis and cost-code category, as the estimate engine reads them. */
export async function estimateInput(db: Db, projectId: string) {
  const project = await db.project.findUnique({ where: { id: projectId }, select: { id: true, code: true, name: true, status: true, projectType: true, builtUpArea: true, estimateOverheadPct: true, estimateContingencyPct: true, estimateProfitPct: true } });
  if (!project) throw notFound('Project');
  const items = await db.boqItem.findMany({
    where: { projectId, isActive: true },
    select: { id: true, itemCode: true, description: true, section: true, unit: true, contractQty: true, unitRate: true, costCode: { select: { category: true } }, rateAnalysis: { select: { component: true, materialId: true, coefficient: true, wastagePct: true, rate: true } } },
  });
  items.sort((a, b) => a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true }));
  return {
    project,
    markups: projectMarkups(project),
    items: items.map((i) => ({
      id: i.id,
      itemCode: i.itemCode,
      description: i.description,
      section: i.section,
      unit: i.unit,
      qty: i.contractQty.toString(),
      unitRate: i.unitRate.toString(),
      category: i.costCode?.category ?? null,
      lines: i.rateAnalysis.map((l) => ({ component: l.component, materialId: l.materialId, coefficient: l.coefficient.toString(), wastagePct: l.wastagePct.toString(), rate: l.rate.toString() })),
    })),
  };
}

export async function estimateFor(db: Db, projectId: string, whatIf?: WhatIf) {
  const input = await estimateInput(db, projectId);
  return { ...input, estimate: computeEstimate(input.items, input.markups, input.project.builtUpArea?.toString() ?? null, whatIf) };
}

/** Quick estimate totals for many projects: BOQ direct cost × markup factor. */
export async function estimateTotals(db: Db, projectIds: string[]) {
  if (!projectIds.length) return new Map<string, { direct: string; total: string }>();
  const projects = await db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, estimateOverheadPct: true, estimateContingencyPct: true, estimateProfitPct: true } });
  const rows = await db.boqItem.findMany({ where: { projectId: { in: projectIds }, isActive: true }, select: { projectId: true, contractQty: true, unitRate: true } });
  const direct = new Map<string, ReturnType<typeof D>>();
  for (const r of rows) direct.set(r.projectId, (direct.get(r.projectId) ?? D(0)).plus(D(r.contractQty.toString()).times(D(r.unitRate.toString()))));
  return new Map(projects.map((p) => {
    const d = direct.get(p.id) ?? D(0);
    return [p.id, { direct: money(d), total: money(d.times(D(markupFactor(projectMarkups(p))))) }];
  }));
}

export type EstimateSnapshot = Pick<EstimateResult, 'items' | 'byBucket' | 'bySection' | 'markups' | 'totals' | 'builtUpArea' | 'perSqft' | 'coverage'>;

/** Saves the current estimate as the next version (v1, v2…). */
export async function saveEstimateVersion(db: Db, ctx: AccessContext, projectId: string, label: string | null, note: string | null) {
  const { estimate } = await estimateFor(db, projectId);
  const last = await db.estimateVersion.aggregate({ where: { projectId }, _max: { versionNo: true } });
  const versionNo = (last._max.versionNo ?? 0) + 1;
  const snapshot: EstimateSnapshot = { items: estimate.items, byBucket: estimate.byBucket, bySection: estimate.bySection, markups: estimate.markups, totals: estimate.totals, builtUpArea: estimate.builtUpArea, perSqft: estimate.perSqft, coverage: estimate.coverage };
  const v = await db.estimateVersion.create({ data: { projectId, versionNo, label, note, directCost: estimate.totals.direct, grandTotal: estimate.totals.total, builtUpArea: estimate.builtUpArea, snapshot: snapshot as never, createdById: ctx.user.id } });
  await audit(db, ctx, { action: 'ESTIMATE_VERSION', entityType: 'estimateVersion', entityId: v.id, projectId, summary: `Estimate v${versionNo}${label ? ` (${label})` : ''} saved: ₹${estimate.totals.total} (direct ₹${estimate.totals.direct})` });
  return v;
}
