import { D, money } from '@toprock/shared';
import type { Db, Tx } from '../lib/prisma.js';
import { businessRule, conflict } from '../lib/errors.js';
import type { AccessContext } from './access.js';
import { audit } from './audit.js';

/** Where a BOQ item's cost per unit comes from when the budget is built. */
type CostBasis = 'COST_RATE' | 'ANALYSIS' | 'BOQ_RATE';

const UNALLOCATED = { code: 'UNALLOC', name: 'Not yet allocated (from BOQ)', category: 'OTHER' };
const OVERHEAD = { code: 'OH-EST', name: 'Site overheads (from estimate)', category: 'OVERHEAD' };

/**
 * Budget from the BOQ, per cost code: direct cost (qty × cost rate) plus contingency at the
 * estimate's contingency % (kept as the line's contingency); the estimate's overhead % goes to the
 * overhead cost code. Profit is not budgeted: it is the margin against the contract value.
 * Cost rate: the cost rate kept from the tender, else the rate analysis, else (in a tender estimate,
 * where BOQ rates are cost rates) the BOQ rate. Items whose only rate is a contract rate are flagged.
 */
export async function budgetPlan(db: Db, projectId: string) {
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { status: true, contractValue: true, budgetBaselinedAt: true, estimateContingencyPct: true, estimateOverheadPct: true } });
  const items = await db.boqItem.findMany({ where: { projectId, isActive: true }, select: { id: true, itemCode: true, description: true, contractQty: true, unitRate: true, costRate: true, analysedRate: true, costCodeId: true } });
  const codes = await db.costCode.findMany({ where: { projectId }, select: { id: true, code: true, name: true, category: true }, orderBy: { code: 'asc' } });
  const overheadCode = codes.find((c) => c.category === 'OVERHEAD') ?? null;
  const cPct = D(project.estimateContingencyPct.toString());
  const oPct = D(project.estimateOverheadPct.toString());
  const byCode = new Map<string | null, { direct: ReturnType<typeof D>; items: number }>();
  const basisCount: Record<CostBasis, number> = { COST_RATE: 0, ANALYSIS: 0, BOQ_RATE: 0 };
  const atContractRate: string[] = [];
  let direct = D(0);
  for (const i of items) {
    let rate: ReturnType<typeof D>;
    let basis: CostBasis;
    if (i.costRate !== null) [rate, basis] = [D(i.costRate.toString()), 'COST_RATE'];
    else if (i.analysedRate !== null) [rate, basis] = [D(i.analysedRate.toString()), 'ANALYSIS'];
    else [rate, basis] = [D(i.unitRate.toString()), 'BOQ_RATE'];
    basisCount[basis]++;
    if (basis === 'BOQ_RATE' && project.status !== 'TENDER') atContractRate.push(i.itemCode);
    const amt = D(i.contractQty.toString()).times(rate);
    direct = direct.plus(amt);
    const k = i.costCodeId;
    const g = byCode.get(k) ?? { direct: D(0), items: 0 };
    g.direct = g.direct.plus(amt);
    g.items++;
    byCode.set(k, g);
  }
  const overheadTotal = direct.times(oPct);
  const lines = [...byCode.entries()].map(([costCodeId, g]) => {
    const cc = costCodeId ? codes.find((c) => c.id === costCodeId)! : null;
    const contingency = g.direct.times(cPct);
    return { costCodeId, code: cc?.code ?? UNALLOCATED.code, name: cc?.name ?? UNALLOCATED.name, category: cc?.category ?? UNALLOCATED.category, items: g.items, direct: money(g.direct), contingency: money(contingency), overhead: '0.00', total: money(g.direct.plus(contingency)) };
  });
  if (overheadTotal.gt(0)) {
    const existing = overheadCode ? lines.find((l) => l.costCodeId === overheadCode.id) : null;
    if (existing) {
      existing.overhead = money(overheadTotal);
      existing.total = money(D(existing.total).plus(overheadTotal));
    } else {
      lines.push({ costCodeId: overheadCode?.id ?? null, code: overheadCode?.code ?? OVERHEAD.code, name: overheadCode?.name ?? OVERHEAD.name, category: 'OVERHEAD', items: 0, direct: '0.00', contingency: '0.00', overhead: money(overheadTotal), total: money(overheadTotal) });
    }
  }
  lines.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const budget = lines.reduce((a, l) => a.plus(D(l.total)), D(0));
  const contract = D(project.contractValue.toString());
  const warnings: string[] = [];
  const unalloc = lines.find((l) => l.code === UNALLOCATED.code && !l.costCodeId);
  if (unalloc) warnings.push(`${unalloc.items} BOQ item(s) have no cost code: their cost goes to “${UNALLOCATED.name}”. Give them cost codes and build the budget again, or transfer it after baselining.`);
  if (atContractRate.length) warnings.push(`${atContractRate.length} item(s) have neither a cost rate nor a rate analysis, so their contract (selling) rate is used as cost: ${atContractRate.slice(0, 8).join(', ')}${atContractRate.length > 8 ? '…' : ''}.`);
  if (project.budgetBaselinedAt) warnings.push('The budget is already baselined: change it with a budget revision instead.');
  return {
    lines,
    totals: { direct: money(direct), contingency: money(direct.times(cPct)), overhead: money(overheadTotal), budget: money(budget), contractValue: money(contract), margin: contract.gt(0) ? money(contract.minus(budget)) : null, marginPct: contract.gt(0) ? contract.minus(budget).div(contract).toFixed(4) : null },
    markups: { contingencyPct: cPct.toString(), overheadPct: oPct.toString() },
    basis: basisCount,
    items: items.length,
    baselined: !!project.budgetBaselinedAt,
    warnings,
  };
}

/** Writes the planned budget as the original budget (replacing it). Not after the baseline. */
export async function applyBudgetPlan(tx: Tx, ctx: AccessContext, projectId: string) {
  const plan = await budgetPlan(tx, projectId);
  if (plan.baselined) throw conflict('The original budget is baselined. Use a budget revision or transfer instead.');
  if (!plan.items) throw businessRule('The BOQ is empty');
  const ensure = async (def: typeof UNALLOCATED) => (await tx.costCode.findFirst({ where: { projectId, code: def.code } })) ?? tx.costCode.create({ data: { projectId, code: def.code, name: def.name, category: def.category } });
  await tx.budgetLine.updateMany({ where: { projectId }, data: { originalAmount: '0', contingencyAmount: '0' } });
  for (const l of plan.lines) {
    const costCodeId = l.costCodeId ?? (await ensure(l.category === 'OVERHEAD' ? OVERHEAD : UNALLOCATED)).id;
    const note = `From the BOQ: direct ${l.direct}${D(l.contingency).gt(0) ? `, contingency ${l.contingency}` : ''}${D(l.overhead).gt(0) ? `, overhead ${l.overhead}` : ''}`;
    await tx.budgetLine.upsert({ where: { costCodeId }, create: { projectId, costCodeId, originalAmount: l.total, contingencyAmount: l.contingency, notes: note }, update: { originalAmount: l.total, contingencyAmount: l.contingency, notes: note } });
  }
  await audit(tx, ctx, { action: 'BUDGET_FROM_BOQ', entityType: 'project', entityId: projectId, projectId, summary: `Original budget built from the BOQ: ${plan.totals.budget} (direct ${plan.totals.direct}, contingency ${plan.totals.contingency}, overhead ${plan.totals.overhead}) over ${plan.lines.length} cost code(s)`, after: plan.lines });
  return plan;
}
