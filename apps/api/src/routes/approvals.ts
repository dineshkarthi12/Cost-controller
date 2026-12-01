import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { pageParams, param, parseBody } from '../lib/http.js';
import { notFound, validationError } from '../lib/errors.js';
import { toDateOnly } from '../lib/dates.js';
import { ctxOf } from '../middleware/auth.js';
import { accessibleProjectIds, assertProjectAccess } from '../services/access.js';
import { decide, eligibility, getHandler, loadEntity, requestHistory, withdraw } from '../services/workflow.js';
import { audit } from '../services/audit.js';
import { isMatchDocType, matchCheck } from '../services/matchCheck.js';
import { poValidationQueue } from '../services/poValidation.js';

/** Short match-check result for an inbox row (MR / PR / PO / PO amendment only). */
async function matchSummary(orgId: string, docType: string, entityId: string) {
  if (!isMatchDocType(docType)) return null;
  try {
    const m = await matchCheck(prisma, orgId, docType, entityId);
    return { status: m.status, summary: m.summary, mode: m.mode };
  } catch {
    return null;
  }
}

export const approvalsRouter = Router();

async function enrich(rows: Awaited<ReturnType<typeof prisma.approvalRequest.findMany>>) {
  const userIds = [...new Set(rows.map((r) => r.submittedById))];
  const projectIds = [...new Set(rows.map((r) => r.projectId))];
  const [users, projects] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
    prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, code: true, name: true } }),
  ]);
  const u = new Map(users.map((x) => [x.id, x.name]));
  const p = new Map(projects.map((x) => [x.id, x]));
  return rows.map((r) => {
    let link: string | null = null;
    try {
      link = getHandler(r.docType).link({ id: r.entityId, projectId: r.projectId, status: '' } as never);
    } catch {
      link = null;
    }
    const step = (r.steps as Array<{ stepNo: number; name: string; slaHours: number }>).find((s) => s.stepNo === r.currentStepNo);
    const dueAt = step ? new Date(r.stepStartedAt.getTime() + step.slaHours * 3600_000) : null;
    return { ...r, submittedByName: u.get(r.submittedById) ?? null, project: p.get(r.projectId) ?? null, currentStepName: step?.name ?? null, dueAt, overdue: r.status === 'PENDING' && dueAt ? dueAt < new Date() : false, link };
  });
}

/** Pending requests the user can act on (directly or by delegation), oldest first, with names and links. */
export async function myPendingApprovals(ctx: Parameters<typeof eligibility>[1], projectId?: string) {
  const ids = await accessibleProjectIds(prisma, ctx);
  const pending = await prisma.approvalRequest.findMany({ where: { orgId: ctx.orgId, status: 'PENDING', projectId: projectId ? { in: ids.includes(projectId) ? [projectId] : [] } : { in: ids } }, orderBy: { submittedAt: 'asc' } });
  const mine = [];
  for (const r of pending) {
    const e = await eligibility(prisma, ctx, r);
    if (!e.ok) continue;
    // Separation of duties: your own submissions are not yours to approve unless the workflow allows it.
    if (r.submittedById === ctx.user.id) {
      const def = await prisma.workflowDefinition.findUnique({ where: { id: r.definitionId }, select: { allowSelfApproval: true } });
      if (!def?.allowSelfApproval) continue;
    }
    const already = await prisma.approvalAction.findFirst({ where: { requestId: r.id, stepNo: r.currentStepNo, actorId: ctx.user.id, action: 'APPROVE' } });
    if (!already) mine.push({ ...r, onBehalfOf: e.onBehalfOf ?? null, selfSubmitted: r.submittedById === ctx.user.id });
  }
  return enrich(mine as never);
}

/** Pending requests the current user can act on (directly or by delegation). */
approvalsRouter.get('/inbox', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const rows = await myPendingApprovals(ctx, projectId);
  res.json(await Promise.all(rows.map(async (r) => ({ ...r, match: await matchSummary(ctx.orgId, r.docType, r.entityId) }))));
});

approvalsRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const ids = await accessibleProjectIds(prisma, ctx);
  const { skip, take, page, pageSize } = pageParams(req);
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const where = {
    orgId: ctx.orgId,
    projectId: { in: projectId ? ids.filter((i) => i === projectId) : ids },
    ...(typeof req.query.status === 'string' ? { status: req.query.status as never } : {}),
    ...(typeof req.query.docType === 'string' ? { docType: req.query.docType } : {}),
    ...(req.query.mine === 'true' ? { submittedById: ctx.user.id } : {}),
  };
  const [rows, total] = await Promise.all([prisma.approvalRequest.findMany({ where, orderBy: { submittedAt: 'desc' }, skip, take }), prisma.approvalRequest.count({ where })]);
  res.json({ items: await enrich(rows), total, page, pageSize });
});

approvalsRouter.get('/history', async (req, res) => {
  const ctx = ctxOf(req);
  const docType = String(req.query.docType ?? '');
  const entityId = String(req.query.entityId ?? '');
  if (!docType || !entityId) throw validationError('docType and entityId are required');
  const h = getHandler(docType);
  const e = await loadEntity(prisma, h, entityId);
  await assertProjectAccess(prisma, ctx, e.projectId);
  res.json(await requestHistory(prisma, docType, entityId));
});

/** PO validation queue: POs at the QS validation step (?scope=all: every pending PO with its step). */
approvalsRouter.get('/po-validation', async (req, res) => {
  const ctx = ctxOf(req);
  res.json(await poValidationQueue(prisma, ctx, req.query.scope === 'all' ? 'all' : 'qs'));
});

approvalsRouter.get('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const r = await prisma.approvalRequest.findUnique({ where: { id: param(req, 'id') } });
  if (!r || r.orgId !== ctx.orgId) throw notFound('Approval request');
  await assertProjectAccess(prisma, ctx, r.projectId);
  const [row] = await enrich([r]);
  const elig = r.status === 'PENDING' ? await eligibility(prisma, ctx, r) : { ok: false };
  // Only offer the buttons to someone who may really act: not on their own submission (unless the workflow
  // allows it), and not twice on the same step.
  let canAct = elig.ok;
  if (canAct && r.submittedById === ctx.user.id) canAct = !!(await prisma.workflowDefinition.findUnique({ where: { id: r.definitionId }, select: { allowSelfApproval: true } }))?.allowSelfApproval;
  if (canAct && (await prisma.approvalAction.findFirst({ where: { requestId: r.id, stepNo: r.currentStepNo, actorId: ctx.user.id, action: 'APPROVE' } }))) canAct = false;
  res.json({ ...row, canAct, history: await requestHistory(prisma, r.docType, r.entityId), match: isMatchDocType(r.docType) ? await matchCheck(prisma, ctx.orgId, r.docType, r.entityId) : null });
});

const decisionSchema = z.object({ comment: z.string().max(2000).optional() });

/**
 * Approve, return or reject many requests in one go, each exactly as if done on its own: limits, separation
 * of duties, delegation and match checks all apply. A document that needs its own reason is left for its page.
 * Pass request ids (inbox) or documents { docType, entityId } (a register's selection).
 */
const bulkSchema = z.object({
  action: z.enum(['approve', 'return', 'reject']),
  comment: z.string().max(2000).optional(),
  ids: z.array(z.string()).max(200).optional(),
  entities: z.array(z.object({ docType: z.string(), entityId: z.string() })).max(200).optional(),
});
approvalsRouter.post('/bulk', async (req, res) => {
  const ctx = ctxOf(req);
  const b = parseBody(bulkSchema, req.body);
  if (b.action !== 'approve' && !b.comment?.trim()) throw validationError('A comment is required when rejecting or returning');
  const results: Array<{ id: string | null; title: string; ok: boolean; reason?: string }> = [];
  const requests = b.ids?.length ? await prisma.approvalRequest.findMany({ where: { orgId: ctx.orgId, id: { in: b.ids } }, orderBy: { submittedAt: 'asc' } }) : [];
  if (b.entities?.length) {
    const found = await prisma.approvalRequest.findMany({ where: { orgId: ctx.orgId, status: 'PENDING', OR: b.entities.map((e) => ({ docType: e.docType, entityId: e.entityId })) }, orderBy: { submittedAt: 'asc' } });
    requests.push(...found);
    const pendingIds = new Set(found.map((r) => r.entityId));
    const missing = b.entities.filter((e) => !pendingIds.has(e.entityId)).length;
    if (missing) results.push({ id: null, title: `${missing} document(s)`, ok: false, reason: 'Not waiting for approval' });
  }
  const decision = b.action === 'approve' ? 'APPROVE' : b.action === 'return' ? 'RETURN' : 'REJECT';
  for (const r of requests) {
    try {
      await decide(ctx, r.id, decision, b.comment?.trim() || undefined, { noOverride: true });
      results.push({ id: r.id, title: r.title, ok: true });
    } catch (e) {
      results.push({ id: r.id, title: r.title, ok: false, reason: e instanceof Error ? e.message : 'Could not be done' });
    }
  }
  res.json({ done: results.filter((r) => r.ok).length, skipped: results.filter((r) => !r.ok).length, results });
});

approvalsRouter.post('/:id/approve', async (req, res) => res.json(await decide(ctxOf(req), param(req, 'id'), 'APPROVE', parseBody(decisionSchema, req.body).comment)));
approvalsRouter.post('/:id/reject', async (req, res) => res.json(await decide(ctxOf(req), param(req, 'id'), 'REJECT', parseBody(decisionSchema, req.body).comment)));
approvalsRouter.post('/:id/return', async (req, res) => res.json(await decide(ctxOf(req), param(req, 'id'), 'RETURN', parseBody(decisionSchema, req.body).comment)));
approvalsRouter.post('/:id/withdraw', async (req, res) => res.json(await withdraw(ctxOf(req), param(req, 'id'), parseBody(decisionSchema, req.body).comment)));

// ── Delegations ──
approvalsRouter.get('/delegations/mine', async (req, res) => {
  const ctx = ctxOf(req);
  const rows = await prisma.delegation.findMany({ where: { orgId: ctx.orgId, OR: [{ fromUserId: ctx.user.id }, { toUserId: ctx.user.id }] }, orderBy: { createdAt: 'desc' } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.fromUserId, r.toUserId]) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json(rows.map((r) => ({ ...r, fromName: users.get(r.fromUserId), toName: users.get(r.toUserId) })));
});

approvalsRouter.post('/delegations', async (req, res) => {
  const ctx = ctxOf(req);
  const data = parseBody(z.object({ toUserId: z.string(), startDate: z.string(), endDate: z.string(), docTypes: z.array(z.string()).default([]), reason: z.string().max(500).optional() }), req.body);
  if (data.toUserId === ctx.user.id) throw validationError('You cannot delegate to yourself');
  const to = await prisma.user.findFirst({ where: { id: data.toUserId, orgId: ctx.orgId, status: 'ACTIVE' } });
  if (!to) throw notFound('User');
  const start = toDateOnly(data.startDate)!;
  const end = toDateOnly(data.endDate)!;
  if (end < start) throw validationError('End date must be after start date');
  const d = await prisma.delegation.create({ data: { orgId: ctx.orgId, fromUserId: ctx.user.id, toUserId: data.toUserId, startDate: start, endDate: end, docTypes: data.docTypes, reason: data.reason ?? null } });
  await audit(prisma, ctx, { action: 'DELEGATION_CREATED', entityType: 'delegation', entityId: d.id, summary: `Approvals delegated to ${to.name}`, after: data });
  res.status(201).json(d);
});

approvalsRouter.delete('/delegations/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const d = await prisma.delegation.findFirst({ where: { id: param(req, 'id'), fromUserId: ctx.user.id } });
  if (!d) throw notFound('Delegation');
  await prisma.delegation.update({ where: { id: d.id }, data: { isActive: false } });
  await audit(prisma, ctx, { action: 'DELEGATION_REVOKED', entityType: 'delegation', entityId: d.id });
  res.json({ ok: true });
});
