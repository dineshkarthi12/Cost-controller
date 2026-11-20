/**
 * "Today": one list of what the signed-in person has to do today, across the projects they work on,
 * built from their permissions (so each role sees its own work):
 *  - approvals waiting for them;
 *  - today's site reports still missing (site diary, manpower report, daily labour report);
 *  - their own daily work report (office staff);
 *  - PO deliveries due today or late, to receive with a GRN;
 *  - measurements waiting for site verification;
 *  - their documents still in draft or returned for changes;
 *  - their tasks due today or overdue;
 *  - materials in store below the reorder level.
 * Each section lists at most a few items with a link; `total` is the full count.
 */
import { D } from '@toprock/shared';
import { prisma } from '../lib/prisma.js';
import { toDateOnly } from '../lib/dates.js';
import { accessibleProjectIds, can, type AccessContext } from './access.js';
import { getHandler } from './workflow.js';
import { localNow, missingDailyReports } from './reportReminders.js';
import { myPendingApprovals } from '../routes/approvals.js';

export interface TodayItem {
  id: string;
  title: string;
  detail?: string;
  link: string | null;
  projectId?: string | null;
  projectCode?: string | null;
  overdue?: boolean;
}
export interface TodaySection {
  key: 'approvals' | 'reports' | 'workReport' | 'deliveries' | 'verify' | 'drafts' | 'tasks' | 'lowStock';
  title: string;
  hint: string;
  items: TodayItem[];
  total: number;
  /** Where the full list is. */
  link?: string;
}

const SHOW = 8;
const dmy = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const OPEN_PO = ['APPROVED', 'PARTIALLY_RECEIVED'];
const OPEN_TASK = ['BACKLOG', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_INFO', 'BLOCKED', 'CHANGES_REQUESTED'];
const linkOf = (docType: string, id: string, projectId: string | null) => {
  try {
    return getHandler(docType).link({ id, projectId, status: '' } as never);
  } catch {
    return null;
  }
};

export async function todayFor(ctx: AccessContext) {
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { timezone: true } });
  const { date, weekday } = localNow(org.timezone);
  const day = toDateOnly(date)!;
  const projectIds = await accessibleProjectIds(prisma, ctx);
  const projects = await prisma.project.findMany({ where: { id: { in: projectIds }, orgId: ctx.orgId }, select: { id: true, code: true, name: true, status: true, workWeek: true } });
  const code = new Map(projects.map((p) => [p.id, p.code]));
  const active = projects.filter((p) => p.status === 'ACTIVE');
  const where = (perm: string) => active.filter((p) => can(ctx, perm, p.id)).map((p) => p.id);
  const sections: TodaySection[] = [];

  // Approvals
  const approvals = await myPendingApprovals(ctx);
  sections.push({
    key: 'approvals',
    title: 'Waiting for your approval',
    hint: 'Oldest first. Late ones have passed their approval time.',
    link: '/approvals',
    total: approvals.length,
    items: approvals.slice(0, SHOW).map((a) => ({ id: a.id, title: a.title, detail: [a.currentStepName, a.submittedByName && `from ${a.submittedByName}`].filter(Boolean).join(' · '), link: a.link, projectId: a.projectId, projectCode: a.project?.code ?? null, overdue: a.overdue })),
  });

  // Today's site reports, on the project's working days
  const reportItems: TodayItem[] = [];
  const holidays = new Set((await prisma.projectHoliday.findMany({ where: { projectId: { in: active.map((p) => p.id) }, date: day }, select: { projectId: true } })).map((h) => h.projectId));
  const reporters = active.filter((p) => (can(ctx, 'diary.manage', p.id) || can(ctx, 'manpower.manage', p.id)) && p.workWeek[weekday] !== '0' && !holidays.has(p.id));
  for (const p of reporters) {
    for (const m of await missingDailyReports(p.id, day)) {
      if (!can(ctx, `${m.area}.manage`, p.id)) continue;
      reportItems.push({ id: `${p.id}:${m.key}`, title: `Today's ${m.what}`, detail: p.name, link: m.link, projectId: p.id, projectCode: p.code });
    }
  }
  if (reporters.length) sections.push({ key: 'reports', title: "Today's site reports", hint: 'Enter them before leaving site. "Same as yesterday" on each form copies yesterday’s entry to start from.', total: reportItems.length, items: reportItems.slice(0, SHOW) });

  // Own daily work report (office staff), not on Sundays
  if (can(ctx, 'workreport.submit') && weekday !== 6) {
    const wr = await prisma.workReport.findUnique({ where: { userId_date: { userId: ctx.user.id, date: day } }, select: { status: true } });
    const done = wr && ['SUBMITTED', 'REVIEWED'].includes(wr.status);
    sections.push({ key: 'workReport', title: 'Your daily work report', hint: 'What you did today and tomorrow’s plan.', link: '/work-reports', total: done ? 0 : 1, items: done ? [] : [{ id: 'wr', title: wr ? 'Finish and submit today’s report' : 'Write today’s report', link: '/work-reports' }] });
  }

  // Deliveries due today or late
  const receivers = where('receiving.manage');
  if (receivers.length) {
    const due = await prisma.purchaseOrder.findMany({
      where: { projectId: { in: receivers }, status: { in: OPEN_PO }, deliveryDate: { lte: day } },
      select: { id: true, number: true, projectId: true, deliveryDate: true, supplier: { select: { name: true } } },
      orderBy: { deliveryDate: 'asc' },
    });
    sections.push({
      key: 'deliveries',
      title: 'Deliveries due',
      hint: 'Approved POs due today or late. Record what arrives with a GRN ("Read challan photo" fills it).',
      link: '/procurement/po',
      total: due.length,
      items: due.slice(0, SHOW).map((po) => {
        const late = po.deliveryDate! < day;
        return { id: po.id, title: `${po.number} · ${po.supplier.name}`, detail: late ? `Was due ${dmy(po.deliveryDate!)}` : 'Due today', link: `/procurement/grn/new?poId=${po.id}`, projectId: po.projectId, projectCode: code.get(po.projectId) ?? null, overdue: late };
      }),
    });
  }

  // Measurements waiting for verification (not ones you recorded yourself)
  const verifiers = where('measurement.approve');
  if (verifiers.length) {
    const rows = await prisma.measurement.findMany({ where: { projectId: { in: verifiers }, status: 'SUBMITTED', NOT: [{ createdById: ctx.user.id }, { submittedById: ctx.user.id }] }, select: { id: true, number: true, projectId: true, location: true, submittedQty: true, unit: true }, orderBy: { updatedAt: 'asc' } });
    sections.push({ key: 'verify', title: 'Measurements to verify', hint: 'Check the quantity on site, then verify or return.', link: '/measurement-verification', total: rows.length, items: rows.slice(0, SHOW).map((m) => ({ id: m.id, title: `${m.number} · ${D(m.submittedQty.toString()).toString()} ${m.unit}`, detail: m.location ?? undefined, link: '/measurement-verification', projectId: m.projectId, projectCode: code.get(m.projectId) ?? null })) });
  }

  // Own drafts and returned documents
  const drafts = await prisma.registerEntry.findMany({ where: { orgId: ctx.orgId, ownerId: ctx.user.id, status: { in: ['DRAFT', 'RETURNED'] }, OR: [{ projectId: null }, { projectId: { in: projectIds } }] }, orderBy: { updatedAt: 'desc' } });
  sections.push({
    key: 'drafts',
    title: 'Your drafts and returned documents',
    hint: 'Saved but not submitted, or sent back for changes.',
    total: drafts.length,
    items: drafts.slice(0, SHOW).map((d) => ({ id: d.id, title: `${d.number}${d.title ? ` · ${d.title}` : ''}`, detail: d.status === 'RETURNED' ? 'Returned for changes' : 'Draft', link: linkOf(d.docType, d.entityId, d.projectId), projectId: d.projectId, projectCode: d.projectId ? (code.get(d.projectId) ?? null) : null, overdue: d.status === 'RETURNED' })),
  });

  // Own tasks due today or overdue
  const tasks = await prisma.task.findMany({ where: { projectId: { in: projectIds }, ownerId: ctx.user.id, status: { in: OPEN_TASK }, dueDate: { lte: day } }, select: { id: true, number: true, title: true, dueDate: true, projectId: true }, orderBy: { dueDate: 'asc' } });
  sections.push({ key: 'tasks', title: 'Your tasks due', hint: 'Due today or overdue.', link: '/tasks', total: tasks.length, items: tasks.slice(0, SHOW).map((t) => ({ id: t.id, title: `${t.number} · ${t.title}`, detail: t.dueDate! < day ? `Was due ${dmy(t.dueDate!)}` : 'Due today', link: '/tasks', projectId: t.projectId, projectCode: code.get(t.projectId) ?? null, overdue: t.dueDate! < day })) });

  // Stock below the reorder level
  const keepers = where('stock.manage');
  if (keepers.length) {
    const sums = await prisma.stockTransaction.groupBy({ by: ['projectId', 'materialId'], where: { projectId: { in: keepers } }, _sum: { qty: true } });
    const mats = new Map((await prisma.material.findMany({ where: { id: { in: [...new Set(sums.map((s) => s.materialId))] }, reorderLevel: { not: null } }, select: { id: true, code: true, name: true, unit: true, reorderLevel: true } })).map((m) => [m.id, m]));
    const low = sums
      .map((s) => ({ s, m: mats.get(s.materialId), qty: D(s._sum.qty ?? 0) }))
      .filter((x) => x.m && x.qty.lt(D(x.m.reorderLevel!.toString())))
      .map(({ s, m, qty }) => ({ id: `${s.projectId}:${m!.id}`, title: `${m!.name} (${m!.code})`, detail: `${qty.toDecimalPlaces(3).toString()} ${m!.unit} in store, reorder at ${D(m!.reorderLevel!.toString()).toString()}`, link: '/procurement/mr/new', projectId: s.projectId, projectCode: code.get(s.projectId) ?? null, overdue: qty.lte(0) }));
    sections.push({ key: 'lowStock', title: 'Low stock', hint: 'Below the reorder level: raise an MR before work stops.', link: '/stock', total: low.length, items: low.slice(0, SHOW) });
  }

  const open = sections.reduce((n, s) => n + s.total, 0);
  return { date, open, sections };
}
