import { Router } from 'express';
import { z } from 'zod';
import { D, RATE_COMPONENTS, RATE_SOURCES, money, rateAnalysisTotals, zDecimal, type RateComponent } from '@toprock/shared';
import { prisma, transaction, type Db } from '../lib/prisma.js';
import { param, parseBody, qstr } from '../lib/http.js';
import { businessRule, conflict, forbidden, notFound, validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { assertCan, assertProjectAccess, can, type AccessContext } from '../services/access.js';
import { audit } from '../services/audit.js';
import { currentMaterialRates, labourNormRates, priceLines, recalcBoqRate, recalcTemplateRate, refreshAndLog, type LineIn } from '../services/rates.js';
import { takeoffLinkAllowed } from '../services/takeoff.js';

const COMPONENT_KEYS = Object.keys(RATE_COMPONENTS) as [RateComponent, ...RateComponent[]];
const nonNeg = (dp: number) => zDecimal(dp).refine((v) => !v.startsWith('-'), 'Must not be negative');
const lineSchema = z.object({
  component: z.enum(COMPONENT_KEYS),
  materialId: z.string().nullish(),
  labourNormId: z.string().nullish(),
  description: z.string().trim().min(1, 'Describe the line').max(300),
  unit: z.string().trim().max(20).nullish(),
  coefficient: nonNeg(4),
  wastagePct: nonNeg(6).refine((v) => D(v).lt(1), 'Wastage is a fraction below 100 %').nullish(),
  rateSource: z.enum(RATE_SOURCES).default('MANUAL'),
  rate: nonNeg(4).nullish(),
});
const linesSchema = z.array(lineSchema).max(200);

const lineView = { material: { select: { id: true, code: true, name: true, unit: true } }, labourNorm: { select: { id: true, code: true, name: true, unit: true } } } as const;

/** Lines with their stored rate and today's automatic rate (to show what a refresh would change). */
async function withCurrent<T extends { materialId: string | null; labourNormId: string | null; rateSource: string; rate: unknown }>(db: Db, orgId: string, lines: T[]) {
  const mats = await currentMaterialRates(db, orgId, [...new Set(lines.map((l) => l.materialId).filter((x): x is string => !!x))]);
  const norms = await labourNormRates(db, orgId, [...new Set(lines.map((l) => l.labourNormId).filter((x): x is string => !!x))]);
  return lines.map((l) => {
    const m = l.materialId ? mats.get(l.materialId) : null;
    const n = l.labourNormId ? norms.get(l.labourNormId) : null;
    const current = m?.rate ?? n?.rate ?? null;
    return { ...l, currentRate: current, currentSource: m ? m.source : n ? 'LABOUR_NORM' : null, currentReference: m ? m.reference : (n?.basis ?? null), currentDate: m?.date ?? null, stale: l.rateSource === 'AUTO' && current !== null && !D(current).eq(D(String(l.rate))) };
  });
}

const totalsOf = (lines: Array<{ component: string; coefficient: unknown; wastagePct: unknown; rate: unknown }>) => rateAnalysisTotals(lines.map((l) => ({ component: l.component, coefficient: String(l.coefficient), wastagePct: String(l.wastagePct), rate: String(l.rate) })));

function assertLib(ctx: AccessContext, action: 'view' | 'manage') {
  if (!can(ctx, `boq.${action}`)) throw forbidden(`Missing permission: boq.${action}`);
}

// ───────────────────────────── Rate library (organisation) ─────────────────────────────

export const rateLibraryRouter = Router();

const templateSchema = z.object({
  code: z.string().trim().min(1).max(30).transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(200),
  unit: z.string().trim().min(1).max(20),
  category: z.string().trim().max(100).nullish(),
  specification: z.string().trim().max(2000).nullish(),
  notes: z.string().trim().max(2000).nullish(),
  isActive: z.boolean().optional(),
  lines: linesSchema,
  expectedUpdatedAt: z.string().optional(),
});

rateLibraryRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'view');
  const q = qstr(req, 'q');
  const items = await prisma.rateTemplate.findMany({
    where: { orgId: ctx.orgId, ...(qstr(req, 'active') === 'all' ? {} : { isActive: true }), ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }, { category: { contains: q, mode: 'insensitive' } }] } : {}) },
    include: { lines: { select: { component: true, coefficient: true, wastagePct: true, rate: true } }, _count: { select: { boqItems: true } } },
    orderBy: [{ category: 'asc' }, { code: 'asc' }],
  });
  res.json({
    items: items.map(({ lines, _count, ...t }) => ({ ...t, lineCount: lines.length, usedIn: _count.boqItems, byComponent: totalsOf(lines).byComponent })),
    canManage: can(ctx, 'boq.manage'),
  });
});

/** Current rate of materials (latest PO → newer quotation → standard rate) and of labour norms. */
rateLibraryRouter.get('/current-rates', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'view');
  const q = qstr(req, 'q')?.toLowerCase();
  const mats = [...(await currentMaterialRates(prisma, ctx.orgId)).values()].filter((m) => !q || `${m.code} ${m.name}`.toLowerCase().includes(q)).sort((a, b) => a.code.localeCompare(b.code));
  const norms = [...(await labourNormRates(prisma, ctx.orgId)).values()].filter((n) => !q || `${n.code} ${n.name}`.toLowerCase().includes(q)).sort((a, b) => a.code.localeCompare(b.code));
  res.json({ materials: mats, labour: norms });
});

/** Recent automatic rate refreshes (what changed and where). */
rateLibraryRouter.get('/changes', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'view');
  const ev = await prisma.auditEvent.findMany({ where: { orgId: ctx.orgId, action: 'RATES_REFRESHED' }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, summary: true, after: true, createdAt: true, projectId: true } });
  res.json(ev);
});

/** Re-prices every automatic line from today's material and labour rates. */
rateLibraryRouter.post('/refresh', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'manage');
  res.json(await transaction((tx) => refreshAndLog(tx, ctx, {}, 'Manual refresh')));
});

rateLibraryRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'manage');
  const data = parseBody(templateSchema, req.body);
  const out = await transaction(async (tx) => {
    if (await tx.rateTemplate.findUnique({ where: { orgId_code: { orgId: ctx.orgId, code: data.code } } })) throw conflict(`Rate code ${data.code} already exists in the library`);
    const { priced, errors } = await priceLines(tx, ctx.orgId, data.lines as LineIn[]);
    if (Object.keys(errors).length) throw validationError('Some lines need attention', { fieldErrors: errors });
    const t = await tx.rateTemplate.create({ data: { orgId: ctx.orgId, code: data.code, name: data.name, unit: data.unit, category: data.category ?? null, specification: data.specification ?? null, notes: data.notes ?? null, createdById: ctx.user.id, lines: { create: priced.map(toRow) } } });
    const u = await recalcTemplateRate(tx, t.id);
    await audit(tx, ctx, { action: 'CREATE', entityType: 'rateTemplate', entityId: t.id, summary: `Rate ${t.code} ${t.name} added to the library: ₹${money(u.rate.toString())} per ${t.unit}` });
    return t.id;
  });
  res.status(201).json(await templateDetail(ctx, out));
});

async function templateDetail(ctx: AccessContext, id: string) {
  const t = await prisma.rateTemplate.findFirst({ where: { id, orgId: ctx.orgId }, include: { lines: { orderBy: { lineNo: 'asc' }, include: lineView }, boqItems: { select: { id: true, itemCode: true, project: { select: { id: true, code: true, name: true, status: true } } }, take: 50 } } });
  if (!t) throw notFound('Rate');
  return { ...t, lines: await withCurrent(prisma, ctx.orgId, t.lines), totals: totalsOf(t.lines), canManage: can(ctx, 'boq.manage') };
}

rateLibraryRouter.get('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'view');
  res.json(await templateDetail(ctx, param(req, 'id')));
});

rateLibraryRouter.put('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  assertLib(ctx, 'manage');
  const data = parseBody(templateSchema, req.body);
  await transaction(async (tx) => {
    const t = await tx.rateTemplate.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId } });
    if (!t) throw notFound('Rate');
    if (data.expectedUpdatedAt && new Date(data.expectedUpdatedAt).getTime() !== t.updatedAt.getTime()) throw conflict('This rate was changed by someone else. Reload and try again.');
    if (data.code !== t.code && (await tx.rateTemplate.findUnique({ where: { orgId_code: { orgId: ctx.orgId, code: data.code } } }))) throw conflict(`Rate code ${data.code} already exists`);
    const { priced, errors } = await priceLines(tx, ctx.orgId, data.lines as LineIn[]);
    if (Object.keys(errors).length) throw validationError('Some lines need attention', { fieldErrors: errors });
    await tx.rateTemplateLine.deleteMany({ where: { templateId: t.id } });
    await tx.rateTemplate.update({ where: { id: t.id }, data: { code: data.code, name: data.name, unit: data.unit, category: data.category ?? null, specification: data.specification ?? null, notes: data.notes ?? null, isActive: data.isActive ?? t.isActive, lines: { create: priced.map(toRow) } } });
    const u = await recalcTemplateRate(tx, t.id);
    await audit(tx, ctx, { action: 'UPDATE', entityType: 'rateTemplate', entityId: t.id, summary: `Rate ${data.code} updated: ₹${money(t.rate.toString())} → ₹${money(u.rate.toString())} per ${data.unit}` });
  });
  res.json(await templateDetail(ctx, param(req, 'id')));
});

function toRow(l: Awaited<ReturnType<typeof priceLines>>['priced'][number]) {
  return { lineNo: l.lineNo, component: l.component, materialId: l.materialId ?? null, labourNormId: l.labourNormId ?? null, description: l.description, unit: l.unit ?? null, coefficient: l.coefficient, wastagePct: l.wastagePct ?? '0', rateSource: l.rateSource, rate: l.rate, amount: l.amount, rateUpdatedAt: l.rateUpdatedAt };
}

// ───────────────────────────── Rate analysis of BOQ items (project) ─────────────────────────────

export const rateAnalysisRouter = Router({ mergeParams: true });

rateAnalysisRouter.use(async (req, _res, next) => {
  await assertProjectAccess(prisma, ctxOf(req), param(req, 'projectId'));
  next();
});

const itemSelect = { id: true, itemCode: true, description: true, section: true, unit: true, contractQty: true, unitRate: true, analysedRate: true, rateFromAnalysis: true, rateTemplateId: true, updatedAt: true, rateTemplate: { select: { id: true, code: true, name: true } } } as const;

rateAnalysisRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { status: true } });
  const items = await prisma.boqItem.findMany({ where: { projectId }, select: { ...itemSelect, _count: { select: { rateAnalysis: true } } } });
  items.sort((a, b) => a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true }));
  const stale = await prisma.rateAnalysisLine.findMany({ where: { rateSource: 'AUTO', boqItem: { projectId } }, select: { boqItemId: true, materialId: true, labourNormId: true, rateSource: true, rate: true } });
  const staleItems = new Set((await withCurrent(prisma, ctx.orgId, stale)).filter((l) => l.stale).map((l) => l.boqItemId));
  const rows = items.map(({ _count, ...i }) => ({ ...i, lineCount: _count.rateAnalysis, stale: staleItems.has(i.id), difference: i.analysedRate === null ? null : money(D(i.unitRate.toString()).minus(D(i.analysedRate.toString()))) }));
  res.json({
    items: rows,
    summary: { items: rows.length, analysed: rows.filter((r) => r.lineCount).length, linked: rows.filter((r) => r.rateFromAnalysis).length, stale: staleItems.size, fromLibrary: rows.filter((r) => r.rateTemplateId).length },
    linkAllowed: takeoffLinkAllowed(project.status),
    projectStatus: project.status,
    canManage: can(ctx, 'boq.manage', projectId),
  });
});

/** Re-prices this project's automatic lines from today's rates (tender / planning projects only). */
rateAnalysisRouter.post('/refresh', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { status: true } });
  if (!takeoffLinkAllowed(project.status)) throw businessRule('A live project keeps the rates it was awarded at. Rates refresh at tender and planning stage.');
  res.json(await transaction((tx) => refreshAndLog(tx, ctx, { projectId }, 'Project rates refreshed')));
});

async function itemDetail(ctx: AccessContext, projectId: string, boqItemId: string) {
  const item = await prisma.boqItem.findFirst({ where: { id: boqItemId, projectId }, select: itemSelect });
  if (!item) throw notFound('BOQ item');
  const lines = await prisma.rateAnalysisLine.findMany({ where: { boqItemId }, orderBy: [{ lineNo: 'asc' }, { id: 'asc' }], include: lineView });
  return { item, lines: await withCurrent(prisma, ctx.orgId, lines), totals: totalsOf(lines) };
}

rateAnalysisRouter.get('/:boqItemId', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.view', projectId);
  res.json(await itemDetail(ctx, projectId, param(req, 'boqItemId')));
});

const itemSaveSchema = z.object({ lines: linesSchema, rateFromAnalysis: z.boolean().optional(), expectedUpdatedAt: z.string().optional() });

async function guardLink(projectStatus: string, want: boolean | undefined, had: boolean) {
  if (want && !had && !takeoffLinkAllowed(projectStatus)) throw businessRule('The unit rate of a live project is the contract rate; it does not follow the rate analysis.');
}

rateAnalysisRouter.put('/:boqItemId', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const data = parseBody(itemSaveSchema, req.body);
  await transaction(async (tx) => {
    const item = await tx.boqItem.findFirst({ where: { id: param(req, 'boqItemId'), projectId }, select: { ...itemSelect, project: { select: { status: true } } } });
    if (!item) throw notFound('BOQ item');
    if (data.expectedUpdatedAt && new Date(data.expectedUpdatedAt).getTime() !== item.updatedAt.getTime()) throw conflict('This BOQ item was changed by someone else. Reload and try again.');
    await guardLink(item.project.status, data.rateFromAnalysis, item.rateFromAnalysis);
    const { priced, errors } = await priceLines(tx, ctx.orgId, data.lines as LineIn[]);
    if (Object.keys(errors).length) throw validationError('Some lines need attention', { fieldErrors: errors });
    await tx.rateAnalysisLine.deleteMany({ where: { boqItemId: item.id } });
    if (priced.length) await tx.rateAnalysisLine.createMany({ data: priced.map((l) => ({ ...toRow(l), boqItemId: item.id })) });
    if (data.rateFromAnalysis !== undefined) await tx.boqItem.update({ where: { id: item.id }, data: { rateFromAnalysis: data.rateFromAnalysis } });
    const u = await recalcBoqRate(tx, item.id);
    await audit(tx, ctx, { action: 'RATE_ANALYSIS_SAVED', entityType: 'boqItem', entityId: item.id, projectId, summary: `Rate analysis of ${item.itemCode}: ${priced.length} line(s), ₹${u?.analysedRate ? money(u.analysedRate.toString()) : '—'} per ${item.unit}${u && !D(u.unitRate.toString()).eq(D(item.unitRate.toString())) ? `; BOQ rate ₹${money(item.unitRate.toString())} → ₹${money(u.unitRate.toString())}` : ''}` });
  });
  res.json(await itemDetail(ctx, projectId, param(req, 'boqItemId')));
});

/** Copies a library rate's lines into the BOQ item (priced at today's rates). */
rateAnalysisRouter.post('/:boqItemId/apply-template', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  const data = parseBody(z.object({ templateId: z.string(), rateFromAnalysis: z.boolean().optional() }), req.body);
  await transaction(async (tx) => {
    const item = await tx.boqItem.findFirst({ where: { id: param(req, 'boqItemId'), projectId }, select: { ...itemSelect, project: { select: { status: true } } } });
    if (!item) throw notFound('BOQ item');
    const t = await tx.rateTemplate.findFirst({ where: { id: data.templateId, orgId: ctx.orgId }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    if (!t) throw notFound('Library rate');
    await guardLink(item.project.status, data.rateFromAnalysis, item.rateFromAnalysis);
    const { priced, errors } = await priceLines(tx, ctx.orgId, t.lines.map((l) => ({ component: l.component, materialId: l.materialId, labourNormId: l.labourNormId, description: l.description, unit: l.unit, coefficient: l.coefficient.toString(), wastagePct: l.wastagePct.toString(), rateSource: l.rateSource as 'AUTO' | 'MANUAL', rate: l.rate.toString() })));
    if (Object.keys(errors).length) throw validationError(`Library rate ${t.code} has lines without a current rate`, { fieldErrors: errors });
    await tx.rateAnalysisLine.deleteMany({ where: { boqItemId: item.id } });
    await tx.rateAnalysisLine.createMany({ data: priced.map((l) => ({ ...toRow(l), boqItemId: item.id })) });
    await tx.boqItem.update({ where: { id: item.id }, data: { rateTemplateId: t.id, ...(data.rateFromAnalysis !== undefined ? { rateFromAnalysis: data.rateFromAnalysis } : {}) } });
    const u = await recalcBoqRate(tx, item.id);
    const unitNote = t.unit.toLowerCase() !== item.unit.toLowerCase() ? ` (library unit ${t.unit}, BOQ unit ${item.unit} — check the coefficients)` : '';
    await audit(tx, ctx, { action: 'RATE_TEMPLATE_APPLIED', entityType: 'boqItem', entityId: item.id, projectId, summary: `${item.itemCode} priced from library ${t.code}: ₹${u?.analysedRate ? money(u.analysedRate.toString()) : '—'} per ${item.unit}${unitNote}` });
  });
  res.json(await itemDetail(ctx, projectId, param(req, 'boqItemId')));
});

/** Saves this BOQ item's analysis to the rate library for other projects. */
rateAnalysisRouter.post('/:boqItemId/save-to-library', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  assertCan(ctx, 'boq.manage', projectId);
  assertLib(ctx, 'manage');
  const data = parseBody(z.object({ code: z.string().trim().min(1).max(30).transform((v) => v.toUpperCase()), name: z.string().trim().min(2).max(200), category: z.string().trim().max(100).nullish() }), req.body);
  const id = await transaction(async (tx) => {
    const item = await tx.boqItem.findFirst({ where: { id: param(req, 'boqItemId'), projectId }, select: { id: true, itemCode: true, unit: true, section: true, specification: true, rateAnalysis: { orderBy: { lineNo: 'asc' } } } });
    if (!item) throw notFound('BOQ item');
    if (!item.rateAnalysis.length) throw businessRule('Write the rate analysis first');
    if (await tx.rateTemplate.findUnique({ where: { orgId_code: { orgId: ctx.orgId, code: data.code } } })) throw conflict(`Rate code ${data.code} already exists in the library`);
    const t = await tx.rateTemplate.create({
      data: {
        orgId: ctx.orgId,
        code: data.code,
        name: data.name,
        unit: item.unit,
        category: data.category ?? item.section ?? null,
        specification: item.specification ?? null,
        createdById: ctx.user.id,
        lines: { create: item.rateAnalysis.map((l, i) => ({ lineNo: i + 1, component: l.component, materialId: l.materialId, labourNormId: l.labourNormId, description: l.description, unit: l.unit, coefficient: l.coefficient, wastagePct: l.wastagePct, rateSource: l.rateSource, rate: l.rate, amount: l.amount, rateUpdatedAt: l.rateUpdatedAt })) },
      },
    });
    await recalcTemplateRate(tx, t.id);
    await tx.boqItem.update({ where: { id: item.id }, data: { rateTemplateId: t.id } });
    await audit(tx, ctx, { action: 'CREATE', entityType: 'rateTemplate', entityId: t.id, projectId, summary: `Rate ${t.code} ${t.name} saved to the library from BOQ item ${item.itemCode}` });
    return t.id;
  });
  res.status(201).json(await templateDetail(ctx, id));
});
