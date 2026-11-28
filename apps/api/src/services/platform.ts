/**
 * The operator's view across companies: who signed up, what plan they are on, how much they use, what they paid.
 * It never reads a company's business records (projects, BOQ, bills…), only counts and the administrators' contacts.
 */
import { LIVE_PROJECT_STATUSES, PLANS, orgAccess, type AccessReason } from '@toprock/shared';
import type { Request } from 'express';
import type { Db } from '../lib/prisma.js';
import { config } from '../config.js';
import { AppError, notFound, validationError } from '../lib/errors.js';
import type { AccessContext } from './access.js';

export const PLATFORM_PLANS = ['TRIAL', 'STARTER', 'GROWTH', 'ENTERPRISE', 'STANDARD'] as const;
export type CompanyStatus = AccessReason | 'SUSPENDED';

export function isPlatformAdmin(ctx: Pick<AccessContext, 'user'>) {
  return config.platformAdminEmails.includes(ctx.user.email.toLowerCase());
}

/** Platform pages answer "not found" to everyone else; in production the operator must use two-step sign-in. */
export function assertPlatformAdmin(ctx: AccessContext, _req?: Request) {
  if (!isPlatformAdmin(ctx)) throw notFound('Endpoint');
  if (config.isProd && !ctx.user.mfaEnabled) throw new AppError(403, 'MFA_REQUIRED', 'Turn on two-step sign-in (My account) to use the platform console.');
}

const ORG_SELECT = { id: true, code: true, name: true, isDemo: true, plan: true, trialEndsAt: true, billingCycle: true, subscriptionStatus: true, razorpaySubscriptionId: true, currentPeriodEnd: true, suspendedAt: true, suspendedReason: true, createdAt: true } as const;

export const companyStatus = (o: Parameters<typeof orgAccess>[0] & { suspendedAt: Date | null }): CompanyStatus => (o.suspendedAt ? 'SUSPENDED' : orgAccess(o).reason);

/** What a paying company is worth per month at list prices (yearly ÷ 12). */
function monthlyValue(plan: string, cycle: string | null) {
  const p = PLANS.find((x) => x.code === plan);
  if (!p || p.monthly === null) return 0;
  return cycle === 'YEARLY' && p.yearly !== null ? p.yearly / 12 : p.monthly;
}

export async function companies(db: Db) {
  const [orgs, users, projects, logins, paid] = await Promise.all([
    db.organisation.findMany({ select: ORG_SELECT, orderBy: { createdAt: 'desc' } }),
    db.user.groupBy({ by: ['orgId'], where: { status: { in: ['ACTIVE', 'INVITED'] } }, _count: { _all: true } }),
    db.project.groupBy({ by: ['orgId'], where: { status: { in: LIVE_PROJECT_STATUSES } }, _count: { _all: true } }),
    db.user.groupBy({ by: ['orgId'], _max: { lastLoginAt: true } }),
    db.subscriptionPayment.groupBy({ by: ['orgId'], where: { status: 'captured' }, _sum: { amount: true } }),
  ]);
  const by = <T extends { orgId: string }>(rows: T[]) => new Map(rows.map((r) => [r.orgId, r]));
  const u = by(users);
  const p = by(projects);
  const l = by(logins);
  const pay = by(paid);
  return orgs.map((o) => {
    const status = companyStatus(o);
    return {
      ...o,
      status,
      users: u.get(o.id)?._count._all ?? 0,
      liveProjects: p.get(o.id)?._count._all ?? 0,
      lastActiveAt: l.get(o.id)?._max.lastLoginAt ?? null,
      paidTotal: pay.get(o.id)?._sum.amount?.toString() ?? '0',
      monthlyValue: status === 'ACTIVE' || status === 'PAYMENT_DUE' ? monthlyValue(o.plan, o.billingCycle) : 0,
    };
  });
}

export async function overview(db: Db) {
  const list = await companies(db);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const count = (f: (c: (typeof list)[number]) => boolean) => list.filter(f).length;
  const payments30 = await db.subscriptionPayment.aggregate({ where: { status: 'captured', paidAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } });
  return {
    companies: list.length,
    onTrial: count((c) => c.status === 'TRIAL'),
    trialEnded: count((c) => c.status === 'TRIAL_ENDED'),
    paying: count((c) => c.status === 'ACTIVE' || c.status === 'PAYMENT_DUE'),
    paymentDue: count((c) => c.status === 'PAYMENT_DUE'),
    planEnded: count((c) => c.status === 'ENDED' || c.status === 'CANCELLING'),
    unlimited: count((c) => c.status === 'UNLIMITED'),
    suspended: count((c) => c.status === 'SUSPENDED'),
    signups30: count((c) => c.createdAt >= since),
    trialsEndingIn7: count((c) => c.status === 'TRIAL' && !!c.trialEndsAt && c.trialEndsAt.getTime() - Date.now() < 7 * 86_400_000),
    byPlan: Object.fromEntries(PLANS.map((p) => [p.code, count((c) => c.plan === p.code && c.status !== 'SUSPENDED')])),
    mrr: Math.round(list.reduce((a, c) => a + c.monthlyValue, 0)),
    received30: payments30._sum.amount?.toString() ?? '0',
    payments30: payments30._count._all,
  };
}

export async function company(db: Db, id: string) {
  const o = await db.organisation.findUnique({ where: { id }, select: ORG_SELECT });
  if (!o) throw notFound('Company');
  const [row] = (await companies(db)).filter((c) => c.id === id);
  const [admins, usersByStatus, projectsByStatus, payments, history] = await Promise.all([
    db.user.findMany({ where: { orgId: id, roles: { some: { projectId: null, role: { code: { in: ['SUPER_ADMIN', 'COMPANY_ADMIN'] } } } } }, select: { id: true, name: true, email: true, phone: true, status: true, lastLoginAt: true, mfaEnabled: true }, orderBy: { createdAt: 'asc' } }),
    db.user.groupBy({ by: ['status'], where: { orgId: id }, _count: { _all: true } }),
    db.project.groupBy({ by: ['status'], where: { orgId: id }, _count: { _all: true } }),
    db.subscriptionPayment.findMany({ where: { orgId: id }, orderBy: { paidAt: 'desc' }, take: 50, select: { id: true, razorpayPaymentId: true, plan: true, billingCycle: true, amount: true, currency: true, status: true, paidAt: true, periodEnd: true, invoiceUrl: true } }),
    db.auditEvent.findMany({ where: { orgId: id, action: { in: ['SIGNUP', 'PLAN_CHANGED', 'SUBSCRIPTION_STARTED', 'SUBSCRIPTION_CANCELLED', 'LOGO_UPDATED', 'LOGO_REMOVED', 'PLATFORM_PLAN_SET', 'PLATFORM_SUSPENDED', 'PLATFORM_REACTIVATED'] } }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, action: true, summary: true, createdAt: true } }),
  ]);
  return {
    ...row,
    usersByStatus: Object.fromEntries(usersByStatus.map((r) => [r.status, r._count._all])),
    projectsByStatus: Object.fromEntries(projectsByStatus.map((r) => [r.status, r._count._all])),
    admins,
    payments,
    history,
  };
}

const endOfDay = (d: string) => new Date(`${d}T23:59:59+05:30`);
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Puts a company on a plan by hand (Enterprise deals, bank transfers, a longer trial). Used by the console and by
 * scripts/set-plan.ts; written to the company's audit trail with who did it.
 */
export async function setPlan(db: Db, orgId: string, input: { plan: (typeof PLATFORM_PLANS)[number]; until?: string | null; cycle?: 'MONTHLY' | 'YEARLY' | null }, by: string) {
  const { plan, until, cycle } = input;
  const dated = plan === 'TRIAL' || plan === 'STARTER' || plan === 'GROWTH';
  if (dated && !until) throw validationError(plan === 'TRIAL' ? 'Choose the day the trial ends' : 'Choose the day the plan is paid until');
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw validationError('Use a date like 2027-03-31');
  if (dated && until! < today()) throw validationError('The date must be today or later');
  const data =
    plan === 'TRIAL'
      ? { plan, trialEndsAt: endOfDay(until!) }
      : plan === 'STARTER' || plan === 'GROWTH'
        ? { plan, currentPeriodEnd: endOfDay(until!), subscriptionStatus: 'ACTIVE', billingCycle: cycle ?? 'MONTHLY' }
        : { plan };
  const org = await db.organisation.update({ where: { id: orgId }, data, select: { id: true, name: true } });
  await db.auditEvent.create({ data: { orgId, actorId: null, action: 'PLATFORM_PLAN_SET', entityType: 'organisation', entityId: orgId, summary: `Plan set to ${plan}${until ? ` until ${until}` : ''}${dated && plan !== 'TRIAL' ? ` (${(cycle ?? 'MONTHLY').toLowerCase()})` : ''} by ${by}` } });
  return org;
}

export async function suspend(db: Db, orgId: string, reason: string, by: string) {
  await db.organisation.update({ where: { id: orgId }, data: { suspendedAt: new Date(), suspendedReason: reason } });
  // Everyone in the company is signed out now.
  await db.session.updateMany({ where: { user: { orgId }, revokedAt: null }, data: { revokedAt: new Date() } });
  await db.auditEvent.create({ data: { orgId, actorId: null, action: 'PLATFORM_SUSPENDED', entityType: 'organisation', entityId: orgId, summary: `Company suspended by ${by}: ${reason}` } });
}

export async function reactivate(db: Db, orgId: string, by: string) {
  await db.organisation.update({ where: { id: orgId }, data: { suspendedAt: null, suspendedReason: null } });
  await db.auditEvent.create({ data: { orgId, actorId: null, action: 'PLATFORM_REACTIVATED', entityType: 'organisation', entityId: orgId, summary: `Company reactivated by ${by}` } });
}
