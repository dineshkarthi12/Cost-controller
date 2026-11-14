import { D, TAKEOFF_LINK_STATUSES, qty, takeoffTotals } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { businessRule } from '../lib/errors.js';

/** Whether a project's BOQ contract quantities may follow the take-off (tender / planning stage). */
export function takeoffLinkAllowed(projectStatus: string) {
  return (TAKEOFF_LINK_STATUSES as readonly string[]).includes(projectStatus);
}

/**
 * Recomputes a BOQ item's take-off total from its measurement-sheet lines:
 * takeoffQty = gross − deductions (null without lines); the estimated quantity follows it,
 * and so does the contract quantity when the item is linked and the project is still at
 * tender / planning stage.
 */
export async function syncBoqFromTakeoff(db: Db, boqItemId: string) {
  const item = await db.boqItem.findUnique({ where: { id: boqItemId }, select: { id: true, itemCode: true, estimatedQty: true, contractQty: true, qtyFromTakeoff: true, project: { select: { status: true } } } });
  if (!item) return null;
  const lines = await db.quantityTakeoff.findMany({ where: { boqItemId }, select: { quantity: true, isDeduction: true } });
  if (!lines.length) return db.boqItem.update({ where: { id: boqItemId }, data: { takeoffQty: null } });
  const t = takeoffTotals(lines.map((l) => ({ quantity: l.quantity.toString(), isDeduction: l.isDeduction })));
  if (D(t.net).lt(0)) throw businessRule(`BOQ item ${item.itemCode}: deductions (${t.deductions}) are more than the gross quantity (${t.gross})`);
  const data: Record<string, unknown> = { takeoffQty: t.net, estimatedQty: t.net };
  if (item.qtyFromTakeoff && takeoffLinkAllowed(item.project.status)) data.contractQty = t.net;
  return db.boqItem.update({ where: { id: boqItemId }, data });
}

export const fmtQty = (v: unknown) => (v === null || v === undefined ? null : qty(v as string));
