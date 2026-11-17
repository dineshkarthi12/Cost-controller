/**
 * QS validation of a purchase order: each PO line against what was approved for purchase on its MR / PR line.
 *
 * "Approved for PO" is the approved PR line quantity (the PR is raised from the approved MR). Quantity already
 * ordered on other POs for the same PR line (submitted or approved; for a short-closed PO, what it received) is
 * taken off, so a requirement split across two vendors is not counted twice. Each line is then:
 *  - MATCH: the PO orders exactly the balance still approved;
 *  - PART:  less than the balance (the rest can be ordered later);
 *  - MORE:  more than the balance;
 *  - NO_MR: the line does not come from an approved MR / PR;
 *  - UNIT:  the PO unit cannot be converted to the PR unit.
 * MORE, NO_MR and UNIT need the QS to say why when validating (see assertQsValidatable).
 */
import { D, unitFactor } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { validationError } from '../lib/errors.js';

export type QsLineStatus = 'MATCH' | 'PART' | 'MORE' | 'NO_MR' | 'UNIT';
export const QS_ATTENTION: QsLineStatus[] = ['MORE', 'NO_MR', 'UNIT'];

export interface QsLine {
  lineId: string;
  lineNo: number;
  description: string;
  unit: string;
  materialId: string | null;
  mr: { id: string; number: string } | null;
  pr: { id: string; number: string } | null;
  /** MR quantity of the same material, in the PR unit. */
  mrQty: string | null;
  /** Approved PR line quantity, in the PR unit. */
  approvedQty: string | null;
  /** Ordered for the same PR line on other POs, in the PR unit. */
  otherPoQty: string;
  otherPos: string[];
  /** Approved quantity still to be ordered before this PO, in the PO unit. */
  balanceQty: string | null;
  poQty: string;
  receivedQty: string;
  status: QsLineStatus;
  note: string;
}

const q = (v: ReturnType<typeof D>) => v.toDecimalPlaces(4).toString();
/** POs whose quantity is ordered (or awaiting approval). */
const ORDERING = ['SUBMITTED', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];

export async function qsLineCheck(db: Db, poId: string): Promise<{ lines: QsLine[]; counts: Record<QsLineStatus, number>; attention: number }> {
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
  const prLineIds = po.lines.map((l) => l.prLineId).filter((x): x is string => !!x);
  const prLines = prLineIds.length ? await db.purchaseRequisitionLine.findMany({ where: { id: { in: prLineIds } }, include: { pr: { select: { id: true, number: true, mrId: true } } } }) : [];
  const mrIds = [...new Set(prLines.map((l) => l.pr.mrId).filter((x): x is string => !!x))];
  const mrs = mrIds.length ? await db.materialRequisition.findMany({ where: { id: { in: mrIds } }, select: { id: true, number: true, lines: { select: { materialId: true, qty: true, unit: true } } } }) : [];
  const others = prLineIds.length
    ? await db.purchaseOrderLine.findMany({ where: { prLineId: { in: prLineIds }, poId: { not: po.id }, po: { status: { in: ORDERING } } }, select: { prLineId: true, qty: true, unit: true, receivedQty: true, po: { select: { number: true, status: true } } } })
    : [];

  const lines: QsLine[] = po.lines.map((l) => {
    const base = { lineId: l.id, lineNo: l.lineNo, description: l.description, unit: l.unit, materialId: l.materialId, poQty: q(D(l.qty)), receivedQty: q(D(l.receivedQty)) };
    const pl = l.prLineId ? prLines.find((x) => x.id === l.prLineId) : undefined;
    if (!pl) return { ...base, mr: null, pr: null, mrQty: null, approvedQty: null, otherPoQty: '0', otherPos: [], balanceQty: null, status: 'NO_MR' as const, note: 'Not from an approved MR / PR line' };
    const mr = pl.pr.mrId ? mrs.find((m) => m.id === pl.pr.mrId) : undefined;
    let mrQty: ReturnType<typeof D> | null = null;
    for (const ml of mr?.lines.filter((x) => x.materialId === pl.materialId) ?? []) {
      const f = unitFactor(ml.unit, pl.unit);
      if (f) mrQty = (mrQty ?? D(0)).plus(D(ml.qty).times(f));
    }
    const mine = others.filter((o) => o.prLineId === pl.id);
    let other = D(0);
    for (const o of mine) {
      const f = unitFactor(o.unit, pl.unit) ?? D(1);
      other = other.plus((o.po.status === 'CLOSED' ? D(o.receivedQty) : D(o.qty)).times(f));
    }
    const common = { mr: mr ? { id: mr.id, number: mr.number } : null, pr: { id: pl.pr.id, number: pl.pr.number }, mrQty: mrQty ? q(mrQty) : null, approvedQty: q(D(pl.qty)), otherPoQty: q(other), otherPos: [...new Set(mine.map((o) => o.po.number))] };
    const toPo = unitFactor(pl.unit, l.unit);
    if (!toPo) return { ...base, ...common, balanceQty: null, status: 'UNIT' as const, note: `PO unit ${l.unit} cannot be compared with the PR unit ${pl.unit}` };
    const balance = D(pl.qty).minus(other).times(toPo);
    const poQty = D(l.qty);
    const diff = poQty.minus(balance);
    const eps = D('0.0001');
    if (diff.abs().lte(eps)) return { ...base, ...common, balanceQty: q(balance), status: 'MATCH' as const, note: 'Matches the approved quantity' };
    if (diff.lt(0)) return { ...base, ...common, balanceQty: q(balance), status: 'PART' as const, note: `${q(balance.minus(poQty))} ${l.unit} of the approved quantity left to order` };
    return { ...base, ...common, balanceQty: q(balance), status: 'MORE' as const, note: `${q(diff)} ${l.unit} more than approved${other.gt(0) ? ` (${q(other)} ${pl.unit} already on ${common.otherPos.join(', ')})` : ''}` };
  });
  const counts: Record<QsLineStatus, number> = { MATCH: 0, PART: 0, MORE: 0, NO_MR: 0, UNIT: 0 };
  for (const l of lines) counts[l.status]++;
  return { lines, counts, attention: QS_ATTENTION.reduce((a, s) => a + counts[s], 0) };
}

/** At the QS validation step, a PO with lines beyond what was approved can be validated only with a reason. */
export async function assertQsValidatable(db: Db, poId: string, comment: string | undefined) {
  const { lines, attention } = await qsLineCheck(db, poId);
  if (!attention || (comment?.trim().length ?? 0) >= 5) return;
  const which = lines.filter((l) => QS_ATTENTION.includes(l.status)).map((l) => `line ${l.lineNo}: ${l.note}`);
  throw validationError(`Say why this PO is validated although it differs from the approved MR / PR (${which.join('; ')}), or send it back.`);
}
