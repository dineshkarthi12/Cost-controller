import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { ctxOf } from '../middleware/auth.js';
import { DEFAULT_DOC_TYPES } from '@toprock/shared';
import { accessibleProjectIds, can } from '../services/access.js';

export const searchRouter = Router();

const PATHS: Record<string, string> = {
  purchaseOrder: '/procurement/po',
  materialRequisition: '/procurement/mr',
  purchaseRequisition: '/procurement/pr',
  grn: '/procurement/grn',
  mir: '/procurement/mir',
  rfq: '/procurement/rfq',
  supplierInvoice: '/payables/invoices',
  payment: '/payables/payments',
  expense: '/expenses',
  measurement: '/measurements',
  manpowerReport: '/manpower',
  siteDiary: '/site-diary',
  subcontract: '/subcontractors/contracts',
  contractorBill: '/subcontractor-bills',
  clientBill: '/client-billing/bills',
  variation: '/variations',
  claim: '/risks/claims',
  risk: '/risks',
  task: '/tasks',
  document: '/documents',
  transmittal: '/transmittals',
  rfi: '/transmittals/rfis',
  ncr: '/quality/ncrs',
  inspection: '/quality',
  safetyIncident: '/safety',
  budgetRevision: '/budget/revisions',
  materialIssue: '/stock/issues',
  stockCount: '/stock/counts',
  equipmentLog: '/equipment/logs',
  contract: '/contracts',
  quantityTakeoff: '/takeoff/lines',
  evidence: '/evidence',
  poRevision: '/procurement/po',
  creditNote: '/client-billing/notes',
};

/** Global search across the document register, projects and parties the user may see. */
searchRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) return res.json([]);
  const ids = await accessibleProjectIds(prisma, ctx);
  const [docs, projects, parties] = await Promise.all([
    prisma.registerEntry.findMany({ where: { orgId: ctx.orgId, projectId: { in: ids }, OR: [{ number: { contains: q, mode: 'insensitive' } }, { title: { contains: q, mode: 'insensitive' } }] }, take: 60, orderBy: { updatedAt: 'desc' } }),
    prisma.project.findMany({ where: { id: { in: ids }, OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] }, take: 5 }),
    prisma.party.findMany({ where: { orgId: ctx.orgId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] }, take: 5 }),
  ]);
  // Only documents of areas the user may view (an estimator does not see POs or invoices), and projects only with project.view.
  const areaOf = new Map(DEFAULT_DOC_TYPES.map((d) => [d.code, d.permissionArea]));
  const visibleDocs = docs.filter((d) => { const area = areaOf.get(d.docType); return !!area && can(ctx, `${area}.view`, d.projectId); }).slice(0, 20);
  const visibleProjects = projects.filter((p) => can(ctx, 'project.view', p.id));
  const showParties = can(ctx, 'material.view') || can(ctx, 'procurement.view') || can(ctx, 'subcontract.view');
  res.json([
    ...visibleProjects.map((p) => ({ type: 'Project', label: `${p.code} — ${p.name}`, link: `/projects/${p.id}`, projectId: p.id })),
    ...visibleDocs.map((d) => ({ type: d.docType, label: `${d.number}${d.title ? ' — ' + d.title : ''}`, status: d.status, link: d.entityType === 'poRevision' ? `/procurement/po` : `${PATHS[d.entityType] ?? '/'}/${d.entityType === 'poRevision' ? '' : d.entityId}`, projectId: d.projectId })),
    ...(showParties ? parties : []).map((p) => ({ type: 'Party', label: p.name, link: `/materials/parties/${p.id}`, projectId: null })),
  ]);
});
