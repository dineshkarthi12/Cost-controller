import { D, type DecInput, qty } from '../money.js';
import { calculateMeasurementQty } from './measurement.js';

/** One line of a quantity take-off (measurement sheet): Nos × L × B × D, or a deduction. */
export interface TakeoffLineDims {
  nos?: DecInput;
  length?: DecInput;
  width?: DecInput;
  depth?: DecInput;
  isDeduction?: boolean | null;
}

/** Quantity of one line (always positive) and the same with the sign it adds to the total. */
export function takeoffLineQty(l: TakeoffLineDims): { quantity: string; signed: string; formula: string } {
  const r = calculateMeasurementQty(l);
  return { quantity: r.quantity, signed: l.isDeduction ? qty(D(r.quantity).neg()) : r.quantity, formula: l.isDeduction ? `Deduct ${r.formula}` : r.formula };
}

/** Gross, deductions and net of a measurement sheet. Lines carry their stored (positive) quantity. */
export function takeoffTotals(lines: Array<{ quantity: DecInput; isDeduction?: boolean | null }>): { gross: string; deductions: string; net: string } {
  let gross = D(0);
  let ded = D(0);
  for (const l of lines) {
    if (l.isDeduction) ded = ded.plus(D(l.quantity));
    else gross = gross.plus(D(l.quantity));
  }
  return { gross: qty(gross), deductions: qty(ded), net: qty(gross.minus(ded)) };
}

/** Difference of the take-off from a BOQ quantity, and as a share of the BOQ quantity. */
export function takeoffDifference(takeoffQty: DecInput, boqQty: DecInput): { difference: string; pct: string | null } {
  const diff = D(takeoffQty).minus(D(boqQty));
  return { difference: qty(diff), pct: D(boqQty).isZero() ? null : diff.div(D(boqQty)).toFixed(4) };
}

/** Only a tender estimate workspace links BOQ quantities / rates to the take-off and rate analysis; a project's contract BOQ changes through variations. */
export const TAKEOFF_LINK_STATUSES = ['TENDER'] as const;
