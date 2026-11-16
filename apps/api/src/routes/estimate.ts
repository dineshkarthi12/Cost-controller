import { Router } from 'express';
import { z } from 'zod';
import { D, ESTIMATE_BUCKETS, TENDER_PROJECT_TYPES, compareEstimates, money, rateLineAmount, zDecimal, type EstimateBucket, type TenderProjectType } from '@toprock/shared';
import { prisma, transaction } from '../lib/prisma.js';
import { param, parseBody, qstr } from '../lib/http.js';
import { businessRule, notFound, validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { accessibleProjectIds, assertCan, assertProjectAccess, can } from '../services/access.js';
import { audit } from '../services/audit.js';
import { projectCostPositions } from '../services/budget.js';
import { estimateFor, estimateTotals, saveEstimateVersion, type EstimateSnapshot } from '../services/estimate.js';
import { eligibility, requestHistory, stepApprovers, submitDocument } from '../services/workflow.js';
import { buildClientBoq, clientBoqPdf, clientBoqXlsx } from '../services/clientBoq.js';

/** Estimate of a project's BOQ: markups, cost split, per sqft, versions, what-if and comparison with other projects. */
export const estimateRouter = Router({ mergeParams: true });

estimateRouter.use(async (req, _res, next) => {
  await assertProjectAccess(prisma, ctxOf(req), param(req, 'projectId'));
  next();
});

const TYPE_KEYS = Object.keys(TENDER_PROJECT_TYPES) as [TenderProjectType, ...TenderProjectType[]];
const BUCKET_KEYS = Object.keys(ESTIMATE_BUCKETS) as [EstimateBucket, ...EstimateBucket[]];
const pct = zDecimal(6).refine((v) => D(v).gte(0) && D(v).lt(1), 'Enter a percentage from 0 to 99.99');
const changePct = zDecimal(6).refine((v) => D(v).gt(-1) && D(v).lte(5), 'Enter a change between −99 % and +500 %');

const versionList = (projectId: string) =>
  prisma.estimateVersion.findMany({ where: { projectId }, orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true, label: true, note: true, directCost: true, grandTotal: true, builtUpArea: true, status: true, approvedAt: true, createdAt: true, createdBy: { select: { name: true } } } });

estimateRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const { project, estimate, items } = await estimateFor(prisma, projectId);
  // Materials in the rate analyses, by value (to pick for a what-if: steel, cement…).
  const used = new Map<string, ReturnType<typeof D>>();
  for (const i of items) for (const l of i.lines) if (l.materialId) used.set(l.materialId, (used.get(l.materialId) ?? D(0)).plus(D(rateLineAmount(l).amount).times(D(i.qty))));
  const mats = await prisma.material.findMany({ where: { id: { in: [...used.keys()] } }, select: { id: true, code: true, name: true, unit: true } });
  const tender = await prisma.tender.findFirst({ where: { workspaceId: projectId }, select: { id: true, number: true, status: true } });
  res.json({
    project,
    tender,
    estimate,
    materialsUsed: mats.map((m) => ({ ...m, amount: money(used.get(m.id)!) })).sort((a, b) => D(b.amount).cmp(D(a.amount))),
    versions: await versionList(projectId),
    canManage: can(ctx, 'boq.manage', projectId),
  });
});

/** Markups and the basis for cost per sqft. A tender workspace keeps its tender in step. */
estimateRouter.put('/settings', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const data = parseBody(z.object({ overheadPct: pct, contingencyPct: pct, profitPct: pct, projectType: z.enum(TYPE_KEYS).nullish(), builtUpArea: zDecimal(2).refine((v) => D(v).gte(0), 'Must not be negative').nullish() }), req.body);
  await transaction(async (tx) => {
    const before = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { estimateOverheadPct: true, estimateContingencyPct: true, estimateProfitPct: true, projectType: true, builtUpArea: true } });
    const area = data.builtUpArea && D(data.builtUpArea).gt(0) ? data.builtUpArea : null;
    await tx.project.update({ where: { id: projectId }, data: { estimateOverheadPct: data.overheadPct, estimateContingencyPct: data.contingencyPct, estimateProfitPct: data.profitPct, ...(data.projectType !== undefined ? { projectType: data.projectType } : {}), ...(data.builtUpArea !== undefined ? { builtUpArea: area } : {}) } });
    await tx.tender.updateMany({ where: { workspaceId: projectId }, data: { ...(data.projectType ? { projectType: data.projectType } : {}), ...(data.builtUpArea !== undefined ? { builtUpArea: area } : {}) } });
    const p = (v: unknown) => `${D(String(v)).times(100).toDecimalPlaces(2).toString()} %`;
    await audit(tx, ctx, { action: 'ESTIMATE_SETTINGS', entityType: 'project', entityId: projectId, projectId, summary: `Estimate markups: overhead ${p(data.overheadPct)}, contingency ${p(data.contingencyPct)}, profit ${p(data.profitPct)} (were ${p(before.estimateOverheadPct)}, ${p(before.estimateContingencyPct)}, ${p(before.estimateProfitPct)})`, before: { ...before }, after: { ...data } });
  });
  const { estimate } = await estimateFor(prisma, projectId);
  res.json({ estimate });
});

const whatIfSchema = z.object({
  materials: z.record(z.string(), changePct).default({}),
  components: z.partialRecord(z.enum(BUCKET_KEYS), changePct).default({}),
  markups: z.object({ overheadPct: pct.optional(), contingencyPct: pct.optional(), profitPct: pct.optional() }).default({}),
});

/** "What if steel goes up 10 %?": the estimate with the changes, compared with the current one. Nothing is saved. */
estimateRouter.post('/what-if', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const w = parseBody(whatIfSchema, req.body);
  const base = await estimateFor(prisma, projectId);
  const changed = await estimateFor(prisma, projectId, w);
  const notAnalysed = Object.keys(w.materials).length ? base.items.filter((i) => !i.lines.length).length : 0;
  const cmp = compareEstimates(base.estimate, changed.estimate);
  res.json({ base: { totals: base.estimate.totals, perSqft: base.estimate.perSqft, byBucket: base.estimate.byBucket }, whatIf: { totals: changed.estimate.totals, perSqft: changed.estimate.perSqft, byBucket: changed.estimate.byBucket, markups: changed.estimate.markups }, comparison: { ...cmp, changed: cmp.changed.slice(0, 30), changedCount: cmp.changed.length }, itemsWithoutAnalysis: notAnalysed });
});

estimateRouter.post('/versions', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const data = parseBody(z.object({ label: z.string().trim().max(100).nullish(), note: z.string().trim().max(2000).nullish() }), req.body);
  const v = await transaction((tx) => saveEstimateVersion(tx, ctx, projectId, data.label || null, data.note || null));
  res.status(201).json(v);
});

estimateRouter.get('/versions/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const v = await prisma.estimateVersion.findFirst({ where: { id: param(req, 'id'), projectId }, include: { createdBy: { select: { name: true } } } });
  if (!v) throw notFound('Estimate version');
  res.json(v);
});

/** Compares two versions, or a version with the current estimate (`current`). */
estimateRouter.get('/compare', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const load = async (key: string | undefined) => {
    if (!key || key === 'current') return { label: 'Current estimate', snap: (await estimateFor(prisma, projectId)).estimate as EstimateSnapshot };
    const v = await prisma.estimateVersion.findFirst({ where: { id: key, projectId } });
    if (!v) throw validationError('Estimate version not found in this project');
    return { label: `v${v.versionNo}${v.label ? ` · ${v.label}` : ''}`, snap: v.snapshot as unknown as EstimateSnapshot };
  };
  const a = await load(qstr(req, 'from'));
  const b = await load(qstr(req, 'to'));
  res.json({ from: a.label, to: b.label, fromPerSqft: a.snap.perSqft, toPerSqft: b.snap.perSqft, ...compareEstimates(a.snap, b.snap) });
});

/** Cost per sqft of other projects and tenders of the same type, beside this estimate. */
estimateRouter.get('/benchmarks', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const { project, estimate } = await estimateFor(prisma, projectId);
  if (!project.projectType) return res.json({ projectType: null, rows: [], summary: null, thisPerSqft: estimate.perSqft?.total ?? null });
  const rows: Array<{ kind: 'TENDER' | 'PROJECT'; id: string; label: string; status: string; area: string; value: string; basis: string; perSqft: string; eacPerSqft: string | null; link: string }> = [];
  if (can(ctx, 'tender.view')) {
    const tenders = await prisma.tender.findMany({ where: { orgId: ctx.orgId, projectType: project.projectType, builtUpArea: { gt: 0 }, NOT: { workspaceId: projectId } }, select: { id: true, number: true, name: true, status: true, builtUpArea: true, submittedValue: true, workspaceId: true } });
    const totals = await estimateTotals(prisma, tenders.map((t) => t.workspaceId).filter((x): x is string => !!x));
    for (const t of tenders) {
      const est = t.workspaceId ? totals.get(t.workspaceId)?.total : null;
      const value = t.submittedValue?.toString() ?? (est && D(est).gt(0) ? est : null);
      if (!value) continue;
      const area = D(t.builtUpArea!.toString());
      rows.push({ kind: 'TENDER', id: t.id, label: `${t.number} · ${t.name}`, status: t.status, area: area.toString(), value: money(value), basis: t.submittedValue ? 'Quoted' : 'Estimate', perSqft: money(D(value).div(area)), eacPerSqft: null, link: `/tenders/${t.id}` });
    }
  }
  const ids = await accessibleProjectIds(prisma, ctx);
  const projects = await prisma.project.findMany({ where: { id: { in: ids, not: projectId }, status: { not: 'TENDER' }, projectType: project.projectType, builtUpArea: { gt: 0 } }, select: { id: true, code: true, name: true, status: true, builtUpArea: true, contractValue: true } });
  for (const p of projects) {
    const area = D(p.builtUpArea!.toString());
    const pos = can(ctx, 'budget.view', p.id) ? await projectCostPositions(prisma, p.id) : null;
    const eac = pos && D(pos.total.eac).gt(0) ? money(D(pos.total.eac).div(area)) : null;
    if (D(p.contractValue.toString()).lte(0) && !eac) continue;
    rows.push({ kind: 'PROJECT', id: p.id, label: `${p.code} · ${p.name}`, status: p.status, area: area.toString(), value: money(p.contractValue.toString()), basis: 'Contract value', perSqft: money(D(p.contractValue.toString()).div(area)), eacPerSqft: eac, link: `/projects/${p.id}` });
  }
  rows.sort((a, b) => D(a.perSqft).cmp(D(b.perSqft)));
  const values = rows.map((r) => D(r.perSqft)).filter((v) => v.gt(0));
  const avg = values.length ? values.reduce((a, v) => a.plus(v), D(0)).div(values.length) : null;
  const mine = estimate.perSqft?.total ?? null;
  res.json({
    projectType: project.projectType,
    thisPerSqft: mine,
    rows,
    summary: avg ? { count: values.length, min: money(values.reduce((a, v) => (v.lt(a) ? v : a))), max: money(values.reduce((a, v) => (v.gt(a) ? v : a))), average: money(avg), thisVsAverage: mine ? D(mine).minus(avg).div(avg).toFixed(4) : null } : null,
  });
});

// ───────── Estimate approval (ESTIMATE workflow) ─────────

/** Sends a saved version for approval: estimation head, then project director (Settings → Approval workflows). */
estimateRouter.post('/versions/:id/submit', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  const v = await prisma.estimateVersion.findFirst({ where: { id: param(req, 'id'), projectId } });
  if (!v) throw notFound('Estimate version');
  const { comment } = parseBody(z.object({ comment: z.string().trim().max(1000).optional() }), req.body);
  // Refuse up front when nobody could approve the first step (e.g. no Estimation Head yet).
  const def = (await prisma.workflowDefinition.findFirst({ where: { orgId: ctx.orgId, projectId, docType: 'ESTIMATE', isActive: true }, include: { steps: { orderBy: { stepNo: 'asc' } } } })) ?? (await prisma.workflowDefinition.findFirst({ where: { orgId: ctx.orgId, projectId: null, docType: 'ESTIMATE', isActive: true }, include: { steps: { orderBy: { stepNo: 'asc' } } } }));
  const first = def?.steps[0];
  if (first) {
    const approvers = (await stepApprovers(prisma, ctx.orgId, projectId, { stepNo: first.stepNo, name: first.name, approverRoleCode: first.approverRoleCode, approverUserId: first.approverUserId, requiredApprovals: first.requiredApprovals, slaHours: first.slaHours, escalateToRoleCode: first.escalateToRoleCode })).filter((u) => u !== ctx.user.id);
    if (!approvers.length) throw businessRule(`Nobody can approve “${first.name}” for this project${first.approverRoleCode ? `: give someone the ${first.approverRoleCode.replace(/_/g, ' ').toLowerCase()} role (Users & Roles)` : ''}, or change the Estimate approval workflow in Settings.`);
  }
  res.json(await submitDocument(ctx, 'ESTIMATE', v.id, comment));
});

estimateRouter.get('/versions/:id/approvals', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const v = await prisma.estimateVersion.findFirst({ where: { id: param(req, 'id'), projectId }, select: { id: true } });
  if (!v) throw notFound('Estimate version');
  const history = await requestHistory(prisma, 'ESTIMATE', v.id);
  const pending = history.find((h) => h.status === 'PENDING');
  const reqRow = pending ? await prisma.approvalRequest.findUnique({ where: { id: pending.id } }) : null;
  const elig = reqRow ? await eligibility(prisma, ctx, reqRow) : null;
  res.json({ history, pendingRequestId: pending?.id ?? null, canDecide: !!elig?.ok, mySubmission: reqRow?.submittedById === ctx.user.id });
});

// ───────── Client BOQ (Excel / PDF, priced or blank) ─────────

estimateRouter.get('/client-boq', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const format = qstr(req, 'format') === 'pdf' ? 'pdf' : 'xlsx';
  const priced = qstr(req, 'priced') !== '0';
  const boq = await buildClientBoq(prisma, ctx.orgId, projectId, { source: qstr(req, 'source'), priced });
  const body = format === 'pdf' ? await clientBoqPdf(boq) : await clientBoqXlsx(boq);
  await audit(prisma, ctx, { action: 'EXPORT', entityType: 'clientBoq', entityId: projectId, projectId, summary: `Client BOQ exported (${format.toUpperCase()}, ${priced ? `priced, total ₹${boq.total}` : 'blank'}; ${boq.sourceLabel})` });
  res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${boq.fileBase}.${format}"`);
  res.setHeader('X-Boq-Source', encodeURIComponent(boq.sourceLabel));
  res.send(body);
});
