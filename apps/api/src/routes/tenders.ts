import { assertProjectSlot } from '../services/plan.js';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { D, TENDER_DOC_CATEGORIES, TENDER_PROJECT_TYPES, TENDER_REMINDER_DAYS, TENDER_STATUS, TENDER_STATUS_LABEL, TENDER_TRANSITIONS, daysBetween, money, nextRevision, zDecimal, type TenderDocCategory, type TenderProjectType, type TenderStatus } from '@toprock/shared';
import { prisma, transaction, type Tx } from '../lib/prisma.js';
import { config } from '../config.js';
import { param, parseBody, qstr } from '../lib/http.js';
import { businessRule, conflict, forbidden, notFound, validationError } from '../lib/errors.js';
import { addDays, isoDate, toDateOnly, today } from '../lib/dates.js';
import { ctxOf } from '../middleware/auth.js';
import { can, type AccessContext } from '../services/access.js';
import { audit, diff } from '../services/audit.js';
import { assertRefsInScope } from '../services/lookups.js';
import { nextNumber } from '../services/numbering.js';
import { notify } from '../services/notifications.js';
import { createProjectRecord } from '../services/projects.js';
import { estimateFor, estimateTotals, saveEstimateVersion, type EstimateSnapshot } from '../services/estimate.js';
import { applyBudgetPlan } from '../services/handover.js';
import { getOrgSettings } from '../services/settings.js';
import { storage } from '../services/storage.js';
import { storeFile } from './files.js';

/** Tender / enquiry register: client, due date, status, estimator, tender documents with revisions. */
export const tendersRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');
const TYPE_KEYS = Object.keys(TENDER_PROJECT_TYPES) as [TenderProjectType, ...TenderProjectType[]];
const DOC_KEYS = Object.keys(TENDER_DOC_CATEGORIES) as [TenderDocCategory, ...TenderDocCategory[]];

const fields = {
  name: z.string().trim().min(2, 'Enter the project name').max(200),
  clientId: z.string().nullish(),
  clientName: z.string().trim().max(200).nullish(),
  location: z.string().trim().max(300).nullish(),
  projectType: z.enum(TYPE_KEYS).optional(),
  builtUpArea: zDecimal(2).nullish(),
  receivedDate: ymd.nullish(),
  dueDate: ymd,
  dueTime: z.string().regex(/^\d{2}:\d{2}$/, 'Time must be HH:MM').nullish(),
  estimatorId: z.string().nullish(),
  remarks: z.string().trim().max(2000).nullish(),
};
const createSchema = z.object(fields);
const updateSchema = z.object(fields).partial().extend({ expectedUpdatedAt: z.string().optional() });
const statusSchema = z.object({
  status: z.enum(TENDER_STATUS),
  submittedValue: zDecimal(2).nullish(),
  submittedAt: ymd.nullish(),
  decidedAt: ymd.nullish(),
  outcomeNote: z.string().trim().max(2000).nullish(),
});
const docSchema = z.object({
  category: z.enum(DOC_KEYS),
  title: z.string().trim().min(1, 'Enter the document title').max(250),
  docNo: z.string().trim().max(100).nullish(),
  revision: z.string().trim().max(20).nullish(),
  receivedDate: ymd.nullish(),
  remarks: z.string().trim().max(1000).nullish(),
});

function assertView(ctx: AccessContext) {
  if (!can(ctx, 'tender.view')) throw forbidden('Missing permission: tender.view');
}
function assertManage(ctx: AccessContext) {
  if (!can(ctx, 'tender.manage')) throw forbidden('Missing permission: tender.manage');
}

const listInclude = {
  client: { select: { id: true, name: true } },
  estimator: { select: { id: true, name: true } },
  workspace: { select: { id: true, code: true, name: true, status: true, contractValue: true } },
  submittedVersion: { select: { id: true, versionNo: true, label: true, grandTotal: true } },
  _count: { select: { documents: { where: { isCurrent: true } } } },
} as const;

async function loadTender(db: Tx | typeof prisma, ctx: AccessContext, id: string) {
  const t = await db.tender.findFirst({ where: { id, orgId: ctx.orgId }, include: listInclude });
  if (!t) throw notFound('Tender');
  return t;
}
type TenderRow = Awaited<ReturnType<typeof loadTender>>;

/** What the list and detail pages show beside the stored fields. */
function present(t: TenderRow, ctx: AccessContext, value?: { direct: string; total: string } | null) {
  const daysLeft = daysBetween(today(), t.dueDate);
  return {
    ...t,
    clientLabel: t.client?.name ?? t.clientName ?? null,
    documentCount: t._count.documents,
    daysLeft,
    dueAlert: t.status === 'PREPARING' ? (daysLeft < 0 ? 'OVERDUE' : daysLeft <= TENDER_REMINDER_DAYS ? 'DUE_SOON' : null) : null,
    canOpenWorkspace: !!t.workspaceId && (ctx.allProjects || ctx.memberProjectIds.has(t.workspaceId)),
    /** Direct cost of the estimate BOQ, and the estimate with overheads, contingency and profit. */
    boqValue: value?.direct ?? null,
    estimateValue: value?.total ?? null,
  };
}

/** Estimate of each workspace: BOQ direct cost and the total with the workspace's markups. */
const boqTotals = (workspaceIds: string[]) => estimateTotals(prisma, workspaceIds);

/** Gives the estimator access to the estimate workspace (project member with the Estimator project role). */
async function addEstimatorToWorkspace(tx: Tx, workspaceId: string, estimatorId: string) {
  await tx.projectMember.upsert({
    where: { projectId_userId: { projectId: workspaceId, userId: estimatorId } },
    create: { projectId: workspaceId, userId: estimatorId, projectRole: 'Estimator' },
    update: { isActive: true },
  });
}

async function workspaceCode(tx: Tx, orgId: string, number: string) {
  const base = number.replace(/[^A-Z0-9-]/gi, '').toUpperCase().slice(0, 12) || 'TND';
  for (let i = 0; i < 50; i++) {
    const code = i === 0 ? base : `${base.slice(0, 12 - String(i).length - 1)}-${i}`;
    if (!(await tx.project.findUnique({ where: { orgId_code: { orgId, code } } }))) return code;
  }
  throw conflict('Could not find a free project code for the estimate workspace');
}

const docKeyOf = (docNo: string | null | undefined, title: string) => (docNo?.trim() || title).toUpperCase().replace(/\s+/g, ' ').trim();

// ───────── Register ─────────

tendersRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertView(ctx);
  const status = qstr(req, 'status');
  const q = qstr(req, 'q');
  const estimatorId = qstr(req, 'estimatorId');
  const due = qstr(req, 'due');
  const d = today();
  const tenders = await prisma.tender.findMany({
    where: {
      orgId: ctx.orgId,
      ...(status ? { status } : {}),
      ...(estimatorId ? { estimatorId: estimatorId === 'me' ? ctx.user.id : estimatorId } : {}),
      ...(due === 'week' ? { status: 'PREPARING', dueDate: { gte: d, lte: addDays(d, 7) } } : due === 'overdue' ? { status: 'PREPARING', dueDate: { lt: d } } : {}),
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { number: { contains: q, mode: 'insensitive' } }, { clientName: { contains: q, mode: 'insensitive' } }, { client: { name: { contains: q, mode: 'insensitive' } } }, { location: { contains: q, mode: 'insensitive' } }] } : {}),
    },
    include: listInclude,
    orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
    take: 500,
  });
  const totals = await boqTotals(tenders.map((t) => t.workspaceId).filter((x): x is string => !!x));
  const items = tenders.map((t) => present(t, ctx, t.workspaceId ? totals.get(t.workspaceId) : null));

  const all = await prisma.tender.findMany({ where: { orgId: ctx.orgId }, select: { status: true, dueDate: true, submittedValue: true } });
  const count = (s: TenderStatus) => all.filter((t) => t.status === s).length;
  const won = count('WON');
  const lost = count('LOST');
  const sum = (s: TenderStatus) => money(all.filter((t) => t.status === s).reduce((a, t) => a.plus(D(t.submittedValue?.toString() ?? 0)), D(0)));
  res.json({
    items,
    summary: {
      preparing: count('PREPARING'),
      dueThisWeek: all.filter((t) => t.status === 'PREPARING' && daysBetween(d, t.dueDate) >= 0 && daysBetween(d, t.dueDate) <= 7).length,
      overdue: all.filter((t) => t.status === 'PREPARING' && daysBetween(d, t.dueDate) < 0).length,
      submitted: count('SUBMITTED'),
      won,
      lost,
      winRate: won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : null,
      submittedValue: sum('SUBMITTED'),
      wonValue: sum('WON'),
    },
    canManage: can(ctx, 'tender.manage'),
  });
});

tendersRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertManage(ctx);
  const data = parseBody(createSchema, req.body);
  if (!data.clientId && !data.clientName) throw validationError('Choose the client or type the client name', { fieldErrors: { clientId: ['Choose the client or type the client name'] } });
  const tender = await transaction(async (tx) => {
    if (data.clientId) await assertRefsInScope(tx, 'clients', ctx.orgId, null, [data.clientId], 'Client');
    if (data.estimatorId) await assertRefsInScope(tx, 'users', ctx.orgId, null, [data.estimatorId], 'Estimator');
    const number = await nextNumber(tx, { orgId: ctx.orgId, docType: 'TENDER' });
    const defaults = (await getOrgSettings(tx, ctx.orgId)).estimateDefaults;
    const workspace = await createProjectRecord(
      tx,
      ctx,
      {
        code: await workspaceCode(tx, ctx.orgId, number),
        name: data.name,
        status: 'TENDER',
        clientId: data.clientId ?? null,
        location: data.location ?? null,
        description: `Estimate workspace of tender ${number}`,
        contractType: 'ITEM_RATE',
        projectType: data.projectType ?? 'OTHER',
        builtUpArea: data.builtUpArea && D(data.builtUpArea).gt(0) ? data.builtUpArea : null,
        estimateOverheadPct: defaults.overheadPct,
        estimateContingencyPct: defaults.contingencyPct,
        estimateProfitPct: defaults.profitPct,
      },
      'STANDARD',
    );
    if (data.estimatorId) await addEstimatorToWorkspace(tx, workspace.id, data.estimatorId);
    const t = await tx.tender.create({
      data: {
        orgId: ctx.orgId,
        number,
        name: data.name,
        clientId: data.clientId ?? null,
        clientName: data.clientId ? null : (data.clientName ?? null),
        location: data.location ?? null,
        projectType: data.projectType ?? 'OTHER',
        builtUpArea: data.builtUpArea ?? null,
        receivedDate: toDateOnly(data.receivedDate ?? isoDate(today())),
        dueDate: toDateOnly(data.dueDate) as Date,
        dueTime: data.dueTime ?? null,
        estimatorId: data.estimatorId ?? null,
        workspaceId: workspace.id,
        remarks: data.remarks ?? null,
        createdById: ctx.user.id,
      },
    });
    await audit(tx, ctx, { action: 'CREATE', entityType: 'tender', entityId: t.id, summary: `Tender ${t.number} ${t.name} registered (due ${data.dueDate})`, after: t });
    if (data.estimatorId && data.estimatorId !== ctx.user.id) await notify(tx, { userIds: [data.estimatorId], type: 'TENDER_ASSIGNED', title: `Tender ${t.number} assigned to you: ${t.name}`, body: `Submission due ${data.dueDate}${data.dueTime ? ` ${data.dueTime}` : ''}`, link: `/tenders/${t.id}`, entityType: 'tender', entityId: t.id });
    return loadTender(tx, ctx, t.id);
  });
  res.status(201).json(present(tender, ctx));
});

tendersRouter.get('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  assertView(ctx);
  const t = await loadTender(prisma, ctx, param(req, 'id'));
  const documents = await prisma.tenderDocument.findMany({
    where: { tenderId: t.id },
    include: { uploadedBy: { select: { id: true, name: true } }, file: { select: { id: true, originalName: true, mimeType: true, size: true } } },
    orderBy: [{ category: 'asc' }, { docKey: 'asc' }, { createdAt: 'desc' }],
  });
  const totals = t.workspaceId ? await boqTotals([t.workspaceId]) : new Map<string, { direct: string; total: string }>();
  const boqItems = t.workspaceId ? await prisma.boqItem.count({ where: { projectId: t.workspaceId, isActive: true } }) : 0;
  const bomItems = t.workspaceId ? await prisma.bomItem.count({ where: { projectId: t.workspaceId } }) : 0;
  const versionSel = { id: true, versionNo: true, label: true, status: true, grandTotal: true, approvedAt: true } as const;
  const latestVersion = t.workspaceId ? await prisma.estimateVersion.findFirst({ where: { projectId: t.workspaceId }, orderBy: { versionNo: 'desc' }, select: versionSel }) : null;
  const approvedVersion = t.workspaceId ? await prisma.estimateVersion.findFirst({ where: { projectId: t.workspaceId, status: 'APPROVED' }, orderBy: { versionNo: 'desc' }, select: versionSel }) : null;
  const needsApproval = (await getOrgSettings(prisma, ctx.orgId)).tenderSubmitNeedsApprovedEstimate && boqItems > 0;
  const events = await prisma.auditEvent.findMany({ where: { orgId: ctx.orgId, entityType: 'tender', entityId: t.id }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, action: true, summary: true, createdAt: true, actorId: true } });
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: events.map((e) => e.actorId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const history = events.map((e) => ({ id: e.id, action: e.action, summary: e.summary, createdAt: e.createdAt, actorName: e.actorId ? (actors.get(e.actorId) ?? null) : null }));
  res.json({
    ...present(t, ctx, t.workspaceId ? (totals.get(t.workspaceId) ?? { direct: '0.00', total: '0.00' }) : null),
    documents,
    workspaceStats: { boqItems, bomItems },
    estimateApproval: { needsApproval, latestVersion, approvedVersion },
    nextStatuses: TENDER_TRANSITIONS[t.status as TenderStatus] ?? [],
    history,
    canManage: can(ctx, 'tender.manage'),
  });
});

tendersRouter.patch('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  assertManage(ctx);
  const data = parseBody(updateSchema, req.body);
  const out = await transaction(async (tx) => {
    const before = await loadTender(tx, ctx, param(req, 'id'));
    if (data.expectedUpdatedAt && new Date(data.expectedUpdatedAt).getTime() !== before.updatedAt.getTime()) throw conflict('Someone else changed this tender. Reload and try again.');
    if (['WON', 'LOST', 'CANCELLED'].includes(before.status)) throw businessRule(`A ${TENDER_STATUS_LABEL[before.status as TenderStatus].toLowerCase()} tender is read-only. Reopen it first.`);
    if (data.clientId) await assertRefsInScope(tx, 'clients', ctx.orgId, null, [data.clientId], 'Client');
    if (data.estimatorId) await assertRefsInScope(tx, 'users', ctx.orgId, null, [data.estimatorId], 'Estimator');
    const { expectedUpdatedAt: _e, ...rest } = data;
    const patch: Record<string, unknown> = { ...rest };
    if ('dueDate' in rest) patch.dueDate = toDateOnly(rest.dueDate);
    if ('receivedDate' in rest) patch.receivedDate = toDateOnly(rest.receivedDate ?? null);
    if (rest.clientId) patch.clientName = null;
    if ('clientId' in rest && !rest.clientId && !(rest.clientName ?? before.clientName)) throw validationError('Choose the client or type the client name');
    const t = await tx.tender.update({ where: { id: before.id }, data: patch as never });
    if (before.workspaceId) {
      const ws: Record<string, unknown> = {};
      if (rest.name) ws.name = rest.name;
      if ('location' in rest) ws.location = rest.location ?? null;
      if ('clientId' in rest) ws.clientId = rest.clientId ?? null;
      if (rest.projectType) ws.projectType = rest.projectType;
      if ('builtUpArea' in rest) ws.builtUpArea = rest.builtUpArea && D(rest.builtUpArea).gt(0) ? rest.builtUpArea : null;
      if (Object.keys(ws).length) await tx.project.update({ where: { id: before.workspaceId }, data: ws });
      if (rest.estimatorId && rest.estimatorId !== before.estimatorId) await addEstimatorToWorkspace(tx, before.workspaceId, rest.estimatorId);
    }
    const d = diff(JSON.parse(JSON.stringify(before)), JSON.parse(JSON.stringify(t)));
    await audit(tx, ctx, { action: 'UPDATE', entityType: 'tender', entityId: t.id, summary: `Tender ${t.number} updated`, before: d.before, after: d.after });
    if (rest.estimatorId && rest.estimatorId !== before.estimatorId && rest.estimatorId !== ctx.user.id) await notify(tx, { userIds: [rest.estimatorId], type: 'TENDER_ASSIGNED', title: `Tender ${t.number} assigned to you: ${t.name}`, body: `Submission due ${isoDate(t.dueDate)}`, link: `/tenders/${t.id}`, entityType: 'tender', entityId: t.id });
    return loadTender(tx, ctx, t.id);
  });
  res.json(present(out, ctx));
});

/** Status change: Preparing → Submitted → Won / Lost, or Cancelled; decided tenders can be reopened. */
tendersRouter.post('/:id/status', async (req, res) => {
  const ctx = ctxOf(req);
  assertManage(ctx);
  const data = parseBody(statusSchema, req.body);
  const out = await transaction(async (tx) => {
    const t = await loadTender(tx, ctx, param(req, 'id'));
    const from = t.status as TenderStatus;
    if (!TENDER_TRANSITIONS[from]?.includes(data.status)) throw businessRule(`A ${TENDER_STATUS_LABEL[from].toLowerCase()} tender cannot be marked ${TENDER_STATUS_LABEL[data.status].toLowerCase()}`);
    const patch: Record<string, unknown> = { status: data.status };
    let approvedVersion: { id: string; versionNo: number; grandTotal: unknown } | null = null;
    const hasBoq = !!t.workspaceId && (await tx.boqItem.count({ where: { projectId: t.workspaceId, isActive: true } })) > 0;
    if (data.status === 'SUBMITTED' && from === 'PREPARING' && hasBoq && (await getOrgSettings(tx, ctx.orgId)).tenderSubmitNeedsApprovedEstimate) {
      approvedVersion = await tx.estimateVersion.findFirst({ where: { projectId: t.workspaceId!, status: 'APPROVED' }, orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true, grandTotal: true } });
      if (!approvedVersion) throw businessRule('The estimate is not approved yet. Save a version under Estimate → Versions and send it for approval (estimation head, then project director) before submitting the tender.');
    }
    if (data.status === 'SUBMITTED') {
      let value = data.submittedValue ?? t.submittedValue?.toString() ?? (approvedVersion ? String(approvedVersion.grandTotal) : null);
      if (!value && t.workspaceId) value = (await boqTotals([t.workspaceId])).get(t.workspaceId)?.total ?? null;
      if (!value || D(value).lte(0)) throw validationError('Enter the quoted (submitted) value', { fieldErrors: { submittedValue: ['Enter the quoted value'] } });
      patch.submittedValue = value;
      if (from === 'PREPARING') patch.submittedAt = data.submittedAt ? new Date(`${data.submittedAt}T00:00:00Z`) : new Date();
      patch.decidedAt = null;
    }
    if (data.status === 'WON' || data.status === 'LOST') {
      if (data.status === 'LOST' && !data.outcomeNote) throw validationError('Note why the tender was lost (price, competitor, scope…)', { fieldErrors: { outcomeNote: ['Required for a lost tender'] } });
      patch.decidedAt = toDateOnly(data.decidedAt ?? isoDate(today()));
    }
    if (data.status === 'CANCELLED' && !data.outcomeNote) throw validationError('Note why the tender was cancelled or not bid', { fieldErrors: { outcomeNote: ['Required'] } });
    if ('outcomeNote' in data) patch.outcomeNote = data.outcomeNote ?? null;
    if (data.status === 'PREPARING') patch.decidedAt = null;
    const u = await tx.tender.update({ where: { id: t.id }, data: patch as never });
    // The tender goes out at the approved version; without the approval rule, the estimate as submitted is kept as a version.
    if (approvedVersion) await tx.tender.update({ where: { id: t.id }, data: { submittedVersionId: approvedVersion.id } });
    else if (data.status === 'SUBMITTED' && from === 'PREPARING' && hasBoq) {
      const v = await saveEstimateVersion(tx, ctx, t.workspaceId!, 'Submitted to client', `Quoted ₹${money(String(patch.submittedValue))}`);
      await tx.tender.update({ where: { id: t.id }, data: { submittedVersionId: v.id } });
    }
    await audit(tx, ctx, { action: 'STATUS', entityType: 'tender', entityId: t.id, summary: `Tender ${t.number}: ${TENDER_STATUS_LABEL[from]} → ${TENDER_STATUS_LABEL[data.status]}${approvedVersion ? ` at approved estimate v${approvedVersion.versionNo}` : ''}${data.outcomeNote ? ` (${data.outcomeNote})` : ''}`, before: { status: from }, after: { status: data.status, submittedValue: u.submittedValue } });
    const watchers = [t.estimatorId, t.createdById].filter((x): x is string => !!x && x !== ctx.user.id);
    await notify(tx, { userIds: watchers, type: 'TENDER_STATUS', title: `Tender ${t.number} ${TENDER_STATUS_LABEL[data.status].toLowerCase()}: ${t.name}`, link: `/tenders/${t.id}`, entityType: 'tender', entityId: t.id });
    return loadTender(tx, ctx, t.id);
  });
  res.json(present(out, ctx));
});

// ───────── Tender documents (drawings, specs, client BOQ) with revisions ─────────

tendersRouter.post('/:id/documents', upload.single('file'), async (req, res) => {
  const ctx = ctxOf(req);
  assertManage(ctx);
  const data = parseBody(docSchema, req.body);
  if (!req.file) throw validationError('Choose the file to upload');
  const out = await transaction(async (tx) => {
    const t = await loadTender(tx, ctx, param(req, 'id'));
    if (['WON', 'LOST', 'CANCELLED'].includes(t.status)) throw businessRule('Documents cannot be added to a decided tender');
    const docKey = docKeyOf(data.docNo, data.title);
    const previous = await tx.tenderDocument.findMany({ where: { tenderId: t.id, docKey }, orderBy: { createdAt: 'asc' }, select: { id: true, revision: true } });
    const revision = data.revision?.trim() || nextRevision(previous.map((p) => p.revision));
    if (previous.some((p) => p.revision.toUpperCase() === revision.toUpperCase())) throw conflict(`Revision ${revision} of this document is already uploaded. Upload it as a new revision.`);
    const file = await storeFile(tx, ctx, t.workspaceId, req.file!);
    await tx.tenderDocument.updateMany({ where: { tenderId: t.id, docKey }, data: { isCurrent: false } });
    const doc = await tx.tenderDocument.create({
      data: { tenderId: t.id, category: data.category, docKey, docNo: data.docNo || null, title: data.title, revision, isCurrent: true, receivedDate: toDateOnly(data.receivedDate ?? isoDate(today())), remarks: data.remarks ?? null, fileId: file.id, uploadedById: ctx.user.id },
    });
    await tx.tender.update({ where: { id: t.id }, data: { updatedAt: new Date() } });
    await audit(tx, ctx, { action: 'DOCUMENT_ADDED', entityType: 'tender', entityId: t.id, summary: `${TENDER_DOC_CATEGORIES[data.category]} ${data.docNo ? `${data.docNo} ` : ''}${data.title} rev ${revision} uploaded${previous.length ? ` (supersedes ${previous[previous.length - 1].revision})` : ''}` });
    if (previous.length && t.estimatorId && t.estimatorId !== ctx.user.id) await notify(tx, { userIds: [t.estimatorId], type: 'TENDER_DOCUMENT_REVISED', title: `${t.number}: ${data.title} revised to ${revision}`, body: 'Check the quantities against the new revision', link: `/tenders/${t.id}`, entityType: 'tender', entityId: t.id });
    return doc;
  });
  res.status(201).json(out);
});

tendersRouter.get('/:id/documents/:docId/file', async (req, res) => {
  const ctx = ctxOf(req);
  assertView(ctx);
  const t = await loadTender(prisma, ctx, param(req, 'id'));
  const doc = await prisma.tenderDocument.findFirst({ where: { id: param(req, 'docId'), tenderId: t.id }, include: { file: true } });
  if (!doc) throw notFound('Document');
  const f = doc.file;
  const stream = await storage.get(f.storageKey);
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(f.originalName)}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-File-Sha256', f.sha256);
  if (req.query.download) await audit(prisma, ctx, { action: 'FILE_DOWNLOAD', entityType: 'tender', entityId: t.id, summary: `${doc.title} rev ${doc.revision} (${f.originalName})` });
  stream.pipe(res);
});

/** Removes a wrongly uploaded document revision; the previous revision becomes current again. */
tendersRouter.delete('/:id/documents/:docId', async (req, res) => {
  const ctx = ctxOf(req);
  assertManage(ctx);
  await transaction(async (tx) => {
    const t = await loadTender(tx, ctx, param(req, 'id'));
    if (['WON', 'LOST', 'CANCELLED'].includes(t.status)) throw businessRule('Documents of a decided tender cannot be removed');
    const doc = await tx.tenderDocument.findFirst({ where: { id: param(req, 'docId'), tenderId: t.id } });
    if (!doc) throw notFound('Document');
    await tx.tenderDocument.delete({ where: { id: doc.id } });
    if (doc.isCurrent) {
      const prev = await tx.tenderDocument.findFirst({ where: { tenderId: t.id, docKey: doc.docKey }, orderBy: { createdAt: 'desc' } });
      if (prev) await tx.tenderDocument.update({ where: { id: prev.id }, data: { isCurrent: true } });
    }
    await audit(tx, ctx, { action: 'DOCUMENT_REMOVED', entityType: 'tender', entityId: t.id, summary: `${doc.title} rev ${doc.revision} removed` });
  });
  res.json({ ok: true });
});

// ───────── Due-date reminders (scheduled job) ─────────

/**
 * Daily reminder for tenders still being prepared: from TENDER_REMINDER_DAYS days before the
 * submission date, the estimator and the person who registered the tender are told each day
 * (deduplicated per day); an overdue tender is flagged once a day until its status changes.
 */
export async function tenderReminders() {
  const d = today();
  const key = isoDate(d);
  const due = await prisma.tender.findMany({ where: { status: 'PREPARING', dueDate: { lte: addDays(d, TENDER_REMINDER_DAYS) } }, select: { id: true, number: true, name: true, dueDate: true, dueTime: true, estimatorId: true, createdById: true } });
  let sent = 0;
  for (const t of due) {
    const left = daysBetween(d, t.dueDate);
    const when = left < 0 ? `was due ${isoDate(t.dueDate)} (${-left} day${left === -1 ? '' : 's'} ago)` : left === 0 ? `is due today${t.dueTime ? ` at ${t.dueTime}` : ''}` : `is due in ${left} day${left === 1 ? '' : 's'} (${isoDate(t.dueDate)})`;
    await notify(prisma, {
      userIds: [t.estimatorId, t.createdById].filter((x): x is string => !!x),
      type: left < 0 ? 'TENDER_OVERDUE' : 'TENDER_DUE',
      title: `Tender ${t.number} ${when}: ${t.name}`,
      body: left < 0 ? 'Mark it submitted, or cancelled if it will not be bid' : 'Submission reminder',
      link: `/tenders/${t.id}`,
      entityType: 'tender',
      entityId: t.id,
      dedupeKey: `tender-due:${t.id}:${key}`,
    });
    sent++;
  }
  return { reminders: sent };
}

// ───────── Won: hand the estimate over to execution ─────────

const convertSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9-]{2,12}$/, 'Use 2–12 upper-case letters, digits or dashes'),
  name: z.string().trim().min(2).max(200).optional(),
  status: z.enum(['PLANNING', 'ACTIVE']).default('PLANNING'),
  startDate: ymd.nullish(),
  plannedCompletionDate: ymd.nullish(),
  projectManagerId: z.string().nullish(),
  discountPct: zDecimal(6).refine((v) => D(v).gte(0) && D(v).lt(0.5), 'Discount must be between 0 and 50 %').default('0'),
  createBudget: z.boolean().default(true),
});

/** The estimate the contract is priced from: the version submitted, else the latest approved, else the current estimate. */
async function contractSource(db: Tx | typeof prisma, t: TenderRow) {
  const v = t.submittedVersionId ? await db.estimateVersion.findUnique({ where: { id: t.submittedVersionId } }) : await db.estimateVersion.findFirst({ where: { projectId: t.workspaceId!, status: 'APPROVED' }, orderBy: { versionNo: 'desc' } });
  if (v) return { label: `estimate v${v.versionNo}${v.label ? ` (${v.label})` : ''}`, snap: v.snapshot as unknown as EstimateSnapshot };
  return { label: 'the current estimate', snap: (await estimateFor(db, t.workspaceId!)).estimate as EstimateSnapshot };
}

function contractRates(snap: EstimateSnapshot, discountPct: string) {
  const factor = (D(snap.totals.direct).isZero() ? D(1) : D(snap.totals.total).div(D(snap.totals.direct))).times(D(1).minus(D(discountPct)));
  const items = snap.items.map((i) => {
    const rate = money(D(i.unitRate).times(factor));
    return { ...i, costRate: D(i.unitRate).toDecimalPlaces(4).toString(), contractRate: rate, contractAmount: money(D(i.qty).times(D(rate))) };
  });
  const contractValue = items.reduce((a, i) => a.plus(D(i.contractAmount)), D(0));
  const budget = D(snap.totals.totalCost);
  return { items, contractValue: money(contractValue), budget: money(budget), margin: money(contractValue.minus(budget)), marginPct: contractValue.isZero() ? null : contractValue.minus(budget).div(contractValue).toFixed(4) };
}

/** What converting will do: contract rates and value, budget and margin. */
tendersRouter.get('/:id/convert-preview', async (req, res) => {
  const ctx = ctxOf(req);
  assertView(ctx);
  const t = await loadTender(prisma, ctx, param(req, 'id'));
  if (!t.workspaceId) throw notFound('Estimate workspace');
  const discountPct = typeof req.query.discountPct === 'string' && /^\d+(\.\d+)?$/.test(req.query.discountPct) ? req.query.discountPct : '0';
  const src = await contractSource(prisma, t);
  const r = contractRates(src.snap, discountPct);
  const current = await prisma.boqItem.findMany({ where: { projectId: t.workspaceId, isActive: true }, select: { itemCode: true } });
  const inSnap = new Set(src.snap.items.map((i) => i.itemCode));
  res.json({ source: src.label, quoted: t.submittedValue, ...r, items: r.items.length, notInEstimate: current.filter((c) => !inSnap.has(c.itemCode)).map((c) => c.itemCode), canConvert: t.status === 'WON' && !t.convertedAt && can(ctx, 'project.manage') });
});

tendersRouter.post('/:id/convert', async (req, res) => {
  const ctx = ctxOf(req);
  assertView(ctx);
  if (!can(ctx, 'project.manage')) throw forbidden('Converting a tender into a project needs project.manage (project manager, project director or administrator)');
  const data = parseBody(convertSchema, req.body);
  const out = await transaction(async (tx) => {
    const t = await loadTender(tx, ctx, param(req, 'id'));
    if (t.status !== 'WON') throw businessRule('Only a won tender becomes a project');
    if (t.convertedAt || !t.workspaceId || t.workspace?.status !== 'TENDER') throw conflict('This tender has already been converted into a project');
    const ws = await tx.project.findUniqueOrThrow({ where: { id: t.workspaceId } });
    if (data.code !== ws.code && (await tx.project.findUnique({ where: { orgId_code: { orgId: ctx.orgId, code: data.code } } }))) throw conflict(`Project code ${data.code} already exists`);
    if (data.projectManagerId) await assertRefsInScope(tx, 'users', ctx.orgId, null, [data.projectManagerId], 'Project manager');
    const src = await contractSource(tx, t);
    const r = contractRates(src.snap, data.discountPct);
    if (!r.items.length) throw businessRule('The estimate has no BOQ items: prepare the BOQ before converting');
    // The BOQ becomes the contract BOQ: contract rates, quantities as estimated; the cost rate is kept for the budget.
    const existing = await tx.boqItem.findMany({ where: { projectId: ws.id }, select: { id: true, itemCode: true, remarks: true } });
    const byCode = new Map(existing.map((e) => [e.itemCode, e]));
    for (const i of r.items) {
      const data2 = { costRate: i.costRate, unitRate: i.contractRate, contractQty: i.qty, rateFromAnalysis: false, qtyFromTakeoff: false, isActive: true };
      const e = byCode.get(i.itemCode);
      if (e) await tx.boqItem.update({ where: { id: e.id }, data: data2 });
      else await tx.boqItem.create({ data: { projectId: ws.id, itemCode: i.itemCode, description: i.description, section: i.section, unit: i.unit, estimatedQty: i.qty, ...data2 } });
    }
    const inSnap = new Set(r.items.map((i) => i.itemCode));
    for (const e of existing.filter((x) => !inSnap.has(x.itemCode))) await tx.boqItem.update({ where: { id: e.id }, data: { isActive: false, rateFromAnalysis: false, qtyFromTakeoff: false, remarks: `${e.remarks ? `${e.remarks} ` : ''}[Not in the contract: added after ${src.label}]` } });
    await assertProjectSlot(tx, ctx.orgId); // the workspace becomes a live project
    const p = await tx.project.update({
      where: { id: ws.id },
      data: {
        code: data.code,
        name: data.name ?? ws.name,
        status: data.status,
        contractValue: r.contractValue,
        contractType: ws.contractType,
        description: `Won tender ${t.number}. Contract priced from ${src.label}${D(data.discountPct).gt(0) ? ` less ${D(data.discountPct).times(100).toString()} % negotiated discount` : ''}.`,
        ...(data.startDate ? { startDate: toDateOnly(data.startDate) } : {}),
        ...(data.plannedCompletionDate ? { plannedCompletionDate: toDateOnly(data.plannedCompletionDate) } : {}),
        ...(data.projectManagerId ? { projectManagerId: data.projectManagerId } : {}),
      },
    });
    if (data.projectManagerId) await tx.projectMember.upsert({ where: { projectId_userId: { projectId: p.id, userId: data.projectManagerId } }, create: { projectId: p.id, userId: data.projectManagerId, projectRole: 'Project Manager' }, update: { isActive: true, projectRole: 'Project Manager' } });
    await tx.tender.update({ where: { id: t.id }, data: { convertedAt: new Date(), convertedById: ctx.user.id } });
    const budget = data.createBudget ? await applyBudgetPlan(tx, ctx, p.id) : null;
    await audit(tx, ctx, { action: 'CONVERTED', entityType: 'tender', entityId: t.id, projectId: p.id, summary: `Tender ${t.number} converted into project ${p.code}: contract ₹${r.contractValue} from ${src.label}${budget ? `, budget ₹${budget.totals.budget}` : ''}` });
    await notify(tx, { userIds: [data.projectManagerId, t.estimatorId, t.createdById].filter((x): x is string => !!x && x !== ctx.user.id), type: 'TENDER_CONVERTED', title: `${t.number} is now project ${p.code}: ${p.name}`, body: `Contract value ₹${r.contractValue}`, link: `/projects/${p.id}`, projectId: p.id, entityType: 'tender', entityId: t.id });
    return { projectId: p.id, code: p.code, contractValue: r.contractValue, budget: budget?.totals ?? null, inactivated: existing.filter((x) => !inSnap.has(x.itemCode)).map((x) => x.itemCode) };
  });
  res.json(out);
});
