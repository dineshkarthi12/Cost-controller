import { D, type DecInput, money } from '../money.js';

/** Cost components of a rate analysis (direct cost of one unit of a BOQ item). Overheads and profit are added on the estimate. */
export const RATE_COMPONENTS = {
  MATERIAL: 'Material',
  LABOUR: 'Labour',
  EQUIPMENT: 'Equipment / plant',
  SUBCONTRACT: 'Subcontract',
  OTHER: 'Other / sundries',
} as const;
export type RateComponent = keyof typeof RATE_COMPONENTS;

/**
 * AUTO: the rate follows the material's current rate (latest PO, else quotation, else standard
 * rate) or the labour norm (crew day cost ÷ output per day). MANUAL: typed rate, never changed.
 */
export const RATE_SOURCES = ['AUTO', 'MANUAL'] as const;
export type RateSource = (typeof RATE_SOURCES)[number];

export interface RateLineInput {
  coefficient: DecInput;
  wastagePct?: DecInput; // fraction: 0.05 = 5 %
  rate: DecInput;
}

/** Quantity actually needed per unit (coefficient incl. wastage) and the line amount per unit of the item. */
export function rateLineAmount(l: RateLineInput): { qtyWithWastage: string; amount: string } {
  const q = D(l.coefficient).times(D(1).plus(D(l.wastagePct ?? 0)));
  return { qtyWithWastage: q.toDecimalPlaces(6).toString(), amount: money(q.times(D(l.rate))) };
}

/** Total rate per unit and its split by component. */
export function rateAnalysisTotals(lines: Array<RateLineInput & { component: string }>): { total: string; byComponent: Record<string, string> } {
  const by: Record<string, ReturnType<typeof D>> = {};
  let total = D(0);
  for (const l of lines) {
    const a = D(rateLineAmount(l).amount);
    by[l.component] = (by[l.component] ?? D(0)).plus(a);
    total = total.plus(a);
  }
  return { total: money(total), byComponent: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, money(v)])) };
}

/** Labour cost per unit of work from a productivity norm: (masons × mason day rate + helpers × helper day rate) ÷ output per day. */
export function labourNormRate(norm: { outputPerDay: DecInput; masonsPerCrew: number; helpersPerCrew: number }, rates: { masonDayRate: DecInput; helperDayRate: DecInput }): string {
  const out = D(norm.outputPerDay);
  if (out.lte(0)) return '0.0000';
  const crew = D(norm.masonsPerCrew).times(D(rates.masonDayRate)).plus(D(norm.helpersPerCrew).times(D(rates.helperDayRate)));
  return crew.div(out).toDecimalPlaces(4).toFixed(4);
}

/** Net rate of a purchase-order line after its discount. */
export function netPoRate(rate: DecInput, discountPct: DecInput): string {
  return D(rate).times(D(1).minus(D(discountPct ?? 0))).toDecimalPlaces(4).toFixed(4);
}
