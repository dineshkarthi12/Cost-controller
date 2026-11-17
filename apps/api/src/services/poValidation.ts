/**
 * PO validation screen: where a PO stands in its approval chain (raised → procurement manager → QS → management),
 * the QS line check, the value check (ordered / received / invoiced) and the split by MR; and the queue of POs
 * waiting for QS validation across the projects the user can see.
 */
import { D, money, sum } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';
import { notFound } from '../lib/errors.js';
import { accessibleProjectIds, can, type AccessContext } from './access.js';
import { eligibility, isQsValidationStep, type ResolvedStep } from './workflow.js';
import { qsLineCheck } from './poLineCheck.js';

type Request = Awaited<ReturnType<Db['approvalRequest']['findFirst']>> & object;

const NOT_INVOICED = ['DRAFT', 'REJECTED', 'CANCELLED'];
/** Short names of the PO approval stages, by approver role (other steps keep their own name). */
const SHORT_STAGE: Record<string, string> = { PROCUREMENT_MANAGER: 'Procurement', QUANTITY_SURVEYOR: 'QS', PROJECT_DIRECTOR: 'Management' };
const stageName = (s: { name: string; approverRoleCode: string | null } | undefined) => (s ? (SHORT_STAGE[s.approverRoleCode ?? ''] ?? s.name) : null);
const lineReceivedValue = (l: { receivedQty: unknown; rate: unknown; discountPct: unknown }) => D(l.receivedQty as string).times(D(l.rate as string)).times(D(1).minus(D(l.discountPct as string)));

/** Whether this user can act on the request's current step now (same rules as the approval inbox). */
async function canActOn(db: Db, ctx: AccessContext, req: Request) {
  if (req.status !== 'PENDING') return false;
  const e = await eligibility(db, ctx, req);
  if (!e.ok) return false;
  if (req.submittedById === ctx.user.id) {
    const def = await db.workflowDefinition.findUnique({ where: { id: req.definitionId }, select: { allowSelfApproval: true } });
    if (!def?.allowSelfApproval) return false;
  }
  const already = await db.approvalAction.findFirst({ where: { requestId: req.id, stepNo: req.currentStepNo, actorId: ctx.user.id, action: 'APPROVE' } });
  return !already;
}

export async function poValidationDetail(db: Db, ctx: AccessContext, projectId: string, poId: string) {
  const po = await db.purchaseOrder.findFirst({
    where: { id: poId, projectId },
    include: { lines: { orderBy: { lineNo: 'asc' } }, supplier: { select: { name: true, code: true } }, createdBy: { select: { name: true } }, project: { select: { code: true, name: true } } },
  });
  if (!po) throw notFound('PO');
  const [check, request, invoices] = await Promise.all([
    qsLineCheck(db, po.id),
    db.approvalRequest.findFirst({ where: { docType: 'PO', entityId: po.id }, orderBy: { submittedAt: 'desc' }, include: { actions: { orderBy: { createdAt: 'asc' } } } }),
    db.supplierInvoice.findMany({ where: { poId: po.id, status: { notIn: NOT_INVOICED } }, select: { subtotal: true } }),
  ]);

  // Steps: the ones the latest request was submitted with, else the workflow that would apply now.
  let steps: ResolvedStep[] = (request?.steps as unknown as ResolvedStep[]) ?? [];
  if (!request) {
    const def =
      (await db.workflowDefinition.findFirst({ where: { orgId: ctx.orgId, projectId, docType: 'PO', isActive: true }, include: { steps: { orderBy: { stepNo: 'asc' } } } })) ??
      (await db.workflowDefinition.findFirst({ where: { orgId: ctx.orgId, projectId: null, docType: 'PO', isActive: true }, include: { steps: { orderBy: { stepNo: 'asc' } } } }));
    steps = (def?.steps ?? []).map((s) => ({ stepNo: s.stepNo, name: s.name, approverRoleCode: s.approverRoleCode, approverUserId: s.approverUserId, requiredApprovals: s.requiredApprovals, slaHours: s.slaHours, escalateToRoleCode: s.escalateToRoleCode }));
  }
  const actorIds = [...new Set(request?.actions.map((a) => a.actorId) ?? [])];
  const names = new Map((await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const stages = [
    { key: 'raised', label: 'Raised', state: 'done' as const, by: po.createdBy.name, at: po.createdAt, comment: null as string | null },
    ...steps.map((s) => {
      const acts = request?.actions.filter((a) => a.stepNo === s.stepNo) ?? [];
      const last = acts[acts.length - 1];
      const approved = acts.filter((a) => a.action === 'APPROVE');
      let state: 'done' | 'current' | 'waiting' | 'returned' | 'rejected' = 'waiting';
      if (request?.status === 'APPROVED' || (request && s.stepNo < request.currentStepNo)) state = 'done';
      else if (request?.status === 'PENDING' && s.stepNo === request.currentStepNo) state = 'current';
      else if (request && ['RETURNED', 'REJECTED'].includes(request.status) && s.stepNo === request.currentStepNo) state = request.status === 'RETURNED' ? 'returned' : 'rejected';
      const who = state === 'done' ? approved[approved.length - 1] : ['returned', 'rejected'].includes(state) ? last : undefined;
      return { key: `step-${s.stepNo}`, label: stageName(s)!, stepName: s.name, state, by: who ? (names.get(who.actorId) ?? null) : null, at: who?.createdAt ?? null, comment: who?.comment ?? null, isQsStep: isQsValidationStep('PO', s) };
    }),
  ];

  const current = request?.status === 'PENDING' ? steps.find((s) => s.stepNo === request.currentStepNo) : undefined;
  const lastReturn = request && ['RETURNED', 'REJECTED'].includes(request.status) ? [...request.actions].reverse().find((a) => a.action === 'RETURN' || a.action === 'REJECT') : undefined;
  const received = sum(po.lines.map(lineReceivedValue));

  return {
    po: { id: po.id, number: po.number, status: po.status, orderDate: po.orderDate, deliveryAddress: po.deliveryAddress, currency: po.currency, netAmount: money(po.netAmount), total: money(po.total), supplier: po.supplier, project: po.project, createdBy: po.createdBy.name, createdAt: po.createdAt },
    stages,
    request: request
      ? {
          id: request.id,
          status: request.status,
          currentStepNo: request.currentStepNo,
          currentStepName: current?.name ?? null,
          currentStage: stageName(current),
          atQsStep: isQsValidationStep('PO', current),
          canAct: await canActOn(db, ctx, request),
          sentBack: lastReturn ? { action: lastReturn.action, by: names.get(lastReturn.actorId) ?? null, at: lastReturn.createdAt, comment: lastReturn.comment } : null,
        }
      : null,
    lines: check.lines,
    counts: check.counts,
    attention: check.attention,
    value: { ordered: money(po.netAmount), total: money(po.total), received: money(received), invoiced: money(sum(invoices.map((i) => i.subtotal))), receivedPct: D(po.netAmount).isZero() ? '0' : received.div(D(po.netAmount)).times(100).toDecimalPlaces(1).toString() },
    split: check.lines.map((l) => ({ lineNo: l.lineNo, project: po.project.code, mr: l.mr, pr: l.pr, description: l.description, unit: l.unit, qty: l.poQty, received: l.receivedQty, balance: D(l.poQty).minus(D(l.receivedQty)).toDecimalPlaces(4).toString() })),
  };
}

/**
 * POs pending approval in the user's projects. `scope = 'qs'`: only those at the QS validation step
 * (the QS queue); `'all'`: every pending PO with the step it is at.
 */
export async function poValidationQueue(db: Db, ctx: AccessContext, scope: 'qs' | 'all') {
  const ids = (await accessibleProjectIds(db, ctx)).filter((id) => can(ctx, 'procurement.view', id) || can(ctx, 'po.validate', id));
  const reqs = await db.approvalRequest.findMany({ where: { orgId: ctx.orgId, docType: 'PO', status: 'PENDING', projectId: { in: ids } }, orderBy: { submittedAt: 'asc' } });
  const rows = reqs
    .map((r) => ({ r, step: (r.steps as unknown as ResolvedStep[]).find((s) => s.stepNo === r.currentStepNo) }))
    .filter(({ step }) => scope === 'all' || isQsValidationStep('PO', step));
  if (!rows.length) return [];
  const pos = await db.purchaseOrder.findMany({
    where: { id: { in: rows.map((x) => x.r.entityId) } },
    select: { id: true, number: true, orderDate: true, deliveryAddress: true, netAmount: true, total: true, projectId: true, supplier: { select: { name: true } }, project: { select: { code: true, name: true } }, lines: { select: { receivedQty: true, rate: true, discountPct: true } } },
  });
  const submitters = new Map((await db.user.findMany({ where: { id: { in: [...new Set(rows.map((x) => x.r.submittedById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const out = [];
  for (const { r, step } of rows) {
    const po = pos.find((p) => p.id === r.entityId);
    if (!po) continue;
    const check = await qsLineCheck(db, po.id);
    const received = sum(po.lines.map(lineReceivedValue));
    const dueAt = step ? new Date(r.stepStartedAt.getTime() + step.slaHours * 3600_000) : null;
    out.push({
      requestId: r.id,
      poId: po.id,
      projectId: po.projectId,
      project: po.project,
      number: po.number,
      orderDate: po.orderDate,
      supplierName: po.supplier.name,
      netAmount: money(po.netAmount),
      total: money(po.total),
      deliveryAddress: po.deliveryAddress,
      receivedPct: D(po.netAmount).isZero() ? '0' : received.div(D(po.netAmount)).times(100).toDecimalPlaces(1).toString(),
      stepName: step?.name ?? null,
      stage: stageName(step),
      atQsStep: isQsValidationStep('PO', step),
      submittedAt: r.submittedAt,
      submittedBy: submitters.get(r.submittedById) ?? null,
      dueAt,
      overdue: dueAt ? dueAt < new Date() : false,
      lineCount: check.lines.length,
      counts: check.counts,
      attention: check.attention,
      canAct: await canActOn(db, ctx, r),
    });
  }
  return out;
}
