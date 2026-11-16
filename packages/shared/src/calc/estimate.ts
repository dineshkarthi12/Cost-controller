import { D, type DecInput, money } from '../money.js';
import { rateLineAmount } from './rateAnalysis.js';

/** Cost buckets of an estimate: the rate-analysis components, plus BOQ items that have no analysis and no cost-code category. */
export const ESTIMATE_BUCKETS = {
  MATERIAL: 'Material',
  LABOUR: 'Labour',
  EQUIPMENT: 'Equipment / plant',
  SUBCONTRACT: 'Subcontract',
  OTHER: 'Other / sundries',
  UNANALYSED: 'Not analysed',
} as const;
export type EstimateBucket = keyof typeof ESTIMATE_BUCKETS;

export interface EstimateMarkups {
  overheadPct: DecInput; // fractions: 0.08 = 8 %
  contingencyPct: DecInput;
  profitPct: DecInput;
}

/**
 * Direct cost → + contingency (% of direct) → + overhead (% of direct) = total cost → + profit (% of total cost) = estimate.
 */
export function applyMarkups(direct: DecInput, m: EstimateMarkups) {
  const d = D(direct);
  const contingency = d.times(D(m.contingencyPct));
  const overhead = d.times(D(m.overheadPct));
  const cost = d.plus(contingency).plus(overhead);
  const profit = cost.times(D(m.profitPct));
  return { direct: money(d), contingency: money(contingency), overhead: money(overhead), totalCost: money(cost), profit: money(profit), total: money(cost.plus(profit)) };
}

/** Estimate ÷ direct cost (for quick totals and a priced BOQ). */
export function markupFactor(m: EstimateMarkups): string {
  return D(1).plus(D(m.contingencyPct)).plus(D(m.overheadPct)).times(D(1).plus(D(m.profitPct))).toDecimalPlaces(8).toString();
}

export interface EstimateLine {
  component: string;
  materialId?: string | null;
  coefficient: DecInput;
  wastagePct?: DecInput;
  rate: DecInput;
}
export interface EstimateItemInput {
  id: string;
  itemCode: string;
  description: string;
  section: string | null;
  unit: string;
  qty: DecInput;
  unitRate: DecInput;
  /** Cost-code category, used when the item has no rate analysis. */
  category?: string | null;
  lines: EstimateLine[];
}

/** What-if: % changes per material, per component, and other markups. Fractions (0.1 = +10 %). */
export interface WhatIf {
  materials?: Record<string, DecInput>;
  components?: Record<string, DecInput>;
  markups?: Partial<EstimateMarkups>;
}

const BUCKET_OF_CATEGORY: Record<string, EstimateBucket> = { MATERIAL: 'MATERIAL', LABOUR: 'LABOUR', EQUIPMENT: 'EQUIPMENT', SUBCONTRACT: 'SUBCONTRACT', OVERHEAD: 'OTHER', OTHER: 'OTHER' };
const zero = () => Object.fromEntries(Object.keys(ESTIMATE_BUCKETS).map((k) => [k, D(0)])) as Record<EstimateBucket, ReturnType<typeof D>>;

/**
 * Amount of a BOQ item (qty × rate) split into buckets. With a rate analysis the split follows the
 * analysis, scaled to the BOQ rate; without one, the whole amount goes to the cost-code category.
 * A what-if changes the analysis lines it names (a material's change wins over its component's)
 * and, for items without analysis, the bucket of their category.
 */
export function splitItem(item: EstimateItemInput, whatIf?: WhatIf) {
  const amount = D(item.qty).times(D(item.unitRate));
  const out = zero();
  const pctOf = (l: EstimateLine) => {
    const m = l.materialId ? whatIf?.materials?.[l.materialId] : undefined;
    if (m !== undefined && m !== null && m !== '') return D(m);
    const c = whatIf?.components?.[l.component];
    return c !== undefined && c !== null && c !== '' ? D(c) : D(0);
  };
  let analysed = D(0);
  for (const l of item.lines) analysed = analysed.plus(D(rateLineAmount(l).amount));
  if (item.lines.length && analysed.gt(0)) {
    const scale = amount.div(analysed);
    for (const l of item.lines) {
      const bucket = (l.component in ESTIMATE_BUCKETS ? l.component : 'OTHER') as EstimateBucket;
      const base = D(rateLineAmount(l).amount).times(scale);
      out[bucket] = out[bucket].plus(base.times(D(1).plus(pctOf(l))));
    }
  } else {
    const bucket = (item.category && BUCKET_OF_CATEGORY[item.category]) || 'UNANALYSED';
    const pct = whatIf?.components?.[bucket];
    out[bucket] = amount.times(D(1).plus(pct !== undefined && pct !== null && pct !== '' ? D(pct) : D(0)));
  }
  const total = Object.values(out).reduce((a, v) => a.plus(v), D(0));
  return { amount: money(total), split: Object.fromEntries(Object.entries(out).filter(([, v]) => !v.isZero()).map(([k, v]) => [k, money(v)])) as Partial<Record<EstimateBucket, string>> };
}

export interface EstimateResult {
  items: Array<{ id: string; itemCode: string; description: string; section: string | null; unit: string; qty: string; unitRate: string; amount: string; split: Partial<Record<EstimateBucket, string>>; analysed: boolean }>;
  byBucket: Record<EstimateBucket, string>;
  bySection: Array<{ section: string; amount: string; items: number }>;
  markups: { overheadPct: string; contingencyPct: string; profitPct: string };
  totals: ReturnType<typeof applyMarkups>;
  builtUpArea: string | null;
  perSqft: { direct: string; total: string } | null;
  coverage: { items: number; analysed: number; analysedAmount: string };
}

/** The whole estimate of a BOQ: item amounts and split, buckets, sections, markups, totals and cost per sqft. */
export function computeEstimate(items: EstimateItemInput[], markups: EstimateMarkups, builtUpArea: DecInput | null, whatIf?: WhatIf): EstimateResult {
  const m = { overheadPct: D(whatIf?.markups?.overheadPct ?? markups.overheadPct).toString(), contingencyPct: D(whatIf?.markups?.contingencyPct ?? markups.contingencyPct).toString(), profitPct: D(whatIf?.markups?.profitPct ?? markups.profitPct).toString() };
  const buckets = zero();
  const sections = new Map<string, { amount: ReturnType<typeof D>; items: number }>();
  let direct = D(0);
  let analysedAmount = D(0);
  const rows = items.map((i) => {
    const s = splitItem(i, whatIf);
    for (const [k, v] of Object.entries(s.split)) buckets[k as EstimateBucket] = buckets[k as EstimateBucket].plus(D(v));
    direct = direct.plus(D(s.amount));
    const analysed = i.lines.length > 0;
    if (analysed) analysedAmount = analysedAmount.plus(D(s.amount));
    const key = i.section?.trim() || 'Other items';
    const sec = sections.get(key) ?? { amount: D(0), items: 0 };
    sec.amount = sec.amount.plus(D(s.amount));
    sec.items++;
    sections.set(key, sec);
    const rate = D(i.qty).isZero() ? D(i.unitRate) : D(s.amount).div(D(i.qty));
    return { id: i.id, itemCode: i.itemCode, description: i.description, section: i.section, unit: i.unit, qty: D(i.qty).toString(), unitRate: rate.toDecimalPlaces(4).toString(), amount: s.amount, split: s.split, analysed };
  });
  const totals = applyMarkups(direct, m);
  const area = builtUpArea === null || builtUpArea === undefined || builtUpArea === '' || D(builtUpArea).lte(0) ? null : D(builtUpArea);
  return {
    items: rows,
    byBucket: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, money(v)])) as Record<EstimateBucket, string>,
    bySection: [...sections.entries()].map(([section, v]) => ({ section, amount: money(v.amount), items: v.items })),
    markups: m,
    totals,
    builtUpArea: area ? area.toString() : null,
    perSqft: area ? { direct: money(D(totals.direct).div(area)), total: money(D(totals.total).div(area)) } : null,
    coverage: { items: rows.length, analysed: rows.filter((r) => r.analysed).length, analysedAmount: money(analysedAmount) },
  };
}

/** Item-by-item comparison of two estimates (by item code): changed, added and removed items, and the totals. */
export function compareEstimates(
  a: Pick<EstimateResult, 'items' | 'totals' | 'markups' | 'byBucket'>,
  b: Pick<EstimateResult, 'items' | 'totals' | 'markups' | 'byBucket'>,
) {
  const ai = new Map(a.items.map((i) => [i.itemCode, i]));
  const bi = new Map(b.items.map((i) => [i.itemCode, i]));
  const changed: Array<{ itemCode: string; description: string; unit: string; fromQty: string; toQty: string; fromRate: string; toRate: string; fromAmount: string; toAmount: string; difference: string }> = [];
  for (const [code, x] of bi) {
    const y = ai.get(code);
    if (!y) continue;
    if (!D(x.amount).eq(D(y.amount)) || !D(x.qty).eq(D(y.qty)) || !D(x.unitRate).eq(D(y.unitRate))) {
      changed.push({ itemCode: code, description: x.description, unit: x.unit, fromQty: y.qty, toQty: x.qty, fromRate: y.unitRate, toRate: x.unitRate, fromAmount: y.amount, toAmount: x.amount, difference: money(D(x.amount).minus(D(y.amount))) });
    }
  }
  changed.sort((p, q) => D(q.difference).abs().cmp(D(p.difference).abs()));
  const added = [...bi.values()].filter((x) => !ai.has(x.itemCode)).map((x) => ({ itemCode: x.itemCode, description: x.description, amount: x.amount }));
  const removed = [...ai.values()].filter((x) => !bi.has(x.itemCode)).map((x) => ({ itemCode: x.itemCode, description: x.description, amount: x.amount }));
  const diff = (k: keyof EstimateResult['totals']) => ({ from: a.totals[k], to: b.totals[k], difference: money(D(b.totals[k]).minus(D(a.totals[k]))) });
  return {
    totals: { direct: diff('direct'), contingency: diff('contingency'), overhead: diff('overhead'), profit: diff('profit'), total: diff('total') },
    buckets: Object.keys(ESTIMATE_BUCKETS).map((k) => ({ bucket: k, from: a.byBucket[k as EstimateBucket] ?? '0.00', to: b.byBucket[k as EstimateBucket] ?? '0.00', difference: money(D(b.byBucket[k as EstimateBucket] ?? 0).minus(D(a.byBucket[k as EstimateBucket] ?? 0))) })),
    markups: { from: a.markups, to: b.markups },
    changed,
    added,
    removed,
  };
}
