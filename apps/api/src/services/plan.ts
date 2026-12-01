/**
 * Plans in force: what a company may do (full or read-only), how many users and live projects it may have,
 * and keeping the company's plan in step with its Razorpay subscription.
 */
import { LIVE_PROJECT_STATUSES, PLAN_NAME, orgAccess, planForRazorpayPlanCode, planLimits, type BillingCycle, type PlanCode } from '@toprock/shared';
import type { NextFunction, Request, Response } from 'express';
import type { Db } from '../lib/prisma.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { logger } from '../lib/logger.js';
import { fetchInvoice, planForRazorpayPlan, type RazorpayPayment, type RazorpaySubscription } from './razorpay.js';

const BILLING_SELECT = { id: true, name: true, plan: true, trialEndsAt: true, billingCycle: true, subscriptionStatus: true, razorpaySubscriptionId: true, currentPeriodEnd: true } as const;

export const orgBilling = (db: Db, orgId: string) => db.organisation.findUniqueOrThrow({ where: { id: orgId }, select: BILLING_SELECT });

/** 402: the plan does not allow this; the page offers "Choose a plan". */
const planRequired = (code: string, message: string) => new AppError(402, code, message);

const READ_ONLY_MESSAGE: Record<string, string> = {
  TRIAL_ENDED: 'Your free trial has ended. You can still view and download everything; choose a plan to add or change records.',
  ENDED: 'Your plan has ended. You can still view and download everything; renew your plan to add or change records.',
};

/** Paths that keep working on a read-only company: choosing a plan, and marking notifications read. */
// Sharing documents (a link or an email of their PDF) is looking and downloading, so a read-only company may still do it.
const ALWAYS_ALLOWED = [/^\/api\/subscription(\/|$)/, /^\/api\/platform(\/|$)/, /^\/api\/notifications(\/|$)/, /^\/api\/projects\/[^/]+\/selection\/(share|email)$/];

/** After sign-in: a read-only company may look and download, but nothing that changes records goes through. */
export async function enforcePlan(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || ALWAYS_ALLOWED.some((p) => p.test(req.originalUrl))) return next();
  const ctx = ctxOf(req);
  const access = orgAccess(await orgBilling(prisma, ctx.orgId));
  if (access.mode === 'READ_ONLY') throw planRequired('PLAN_REQUIRED', READ_ONLY_MESSAGE[access.reason] ?? READ_ONLY_MESSAGE.ENDED);
  next();
}

export async function usage(db: Db, orgId: string) {
  const [users, projects] = await Promise.all([
    db.user.count({ where: { orgId, status: { in: ['ACTIVE', 'INVITED'] } } }),
    db.project.count({ where: { orgId, status: { in: LIVE_PROJECT_STATUSES } } }),
  ]);
  return { users, projects };
}

/** Before adding or reactivating a user. */
export async function assertUserSlot(db: Db, orgId: string) {
  const org = await orgBilling(db, orgId);
  const { maxUsers } = planLimits(org.plan);
  if (maxUsers === null) return;
  const { users } = await usage(db, orgId);
  if (users >= maxUsers) throw planRequired('PLAN_LIMIT', `Your ${PLAN_NAME[org.plan as PlanCode] ?? org.plan} plan allows ${maxUsers} users. Deactivate a user, or move to a bigger plan.`);
}

/** Before a project becomes live (created, converted from a tender, or reopened). Tenders do not count. */
export async function assertProjectSlot(db: Db, orgId: string) {
  const org = await orgBilling(db, orgId);
  const { maxProjects } = planLimits(org.plan);
  if (maxProjects === null) return;
  const { projects } = await usage(db, orgId);
  if (projects >= maxProjects) throw planRequired('PLAN_LIMIT', `Your ${PLAN_NAME[org.plan as PlanCode] ?? org.plan} plan allows ${maxProjects} live projects. Complete or close a project, or move to a bigger plan.`);
}

const when = (unix: number | null | undefined) => (unix ? new Date(unix * 1000) : null);

/**
 * Brings the company in step with its Razorpay subscription (after checkout and on every webhook), and records the
 * payment when there is one. A subscription that never became active leaves the company's plan as it was.
 */
export async function applySubscription(db: Db, sub: RazorpaySubscription, payment?: RazorpayPayment | null) {
  const org = (await db.organisation.findUnique({ where: { razorpaySubscriptionId: sub.id }, select: BILLING_SELECT })) ?? (sub.notes?.orgId ? await db.organisation.findUnique({ where: { id: sub.notes.orgId }, select: BILLING_SELECT }) : null);
  if (!org) {
    logger.warn({ subscription: sub.id }, 'Razorpay subscription for an unknown company');
    return null;
  }
  const mapped = planForRazorpayPlan(sub.plan_id) ?? planForRazorpayPlanCode(sub.notes?.plan, sub.notes?.cycle);
  const status = sub.status.toUpperCase();
  const paid = ['ACTIVE', 'PENDING', 'HALTED', 'CANCELLED', 'COMPLETED'].includes(status) && !!sub.current_end;
  const data: Record<string, unknown> = { razorpaySubscriptionId: sub.id, subscriptionStatus: status };
  if (paid && mapped && status === 'ACTIVE') Object.assign(data, { plan: mapped.plan, billingCycle: mapped.cycle });
  if (paid) data.currentPeriodEnd = when(sub.current_end);
  const updated = await db.organisation.update({ where: { id: org.id }, data, select: BILLING_SELECT });
  if (payment && payment.status === 'captured' && mapped) {
    let invoiceUrl: string | null = null;
    if (payment.invoice_id) invoiceUrl = (await fetchInvoice(payment.invoice_id).catch(() => null))?.short_url ?? null;
    await db.subscriptionPayment.upsert({
      where: { razorpayPaymentId: payment.id },
      create: { orgId: org.id, razorpayPaymentId: payment.id, razorpayInvoiceId: payment.invoice_id ?? null, invoiceUrl, plan: mapped.plan, billingCycle: mapped.cycle, amount: (payment.amount / 100).toFixed(2), currency: payment.currency, status: payment.status, paidAt: when(payment.created_at) ?? new Date(), periodStart: when(sub.current_start), periodEnd: when(sub.current_end) },
      update: { status: payment.status, ...(invoiceUrl ? { invoiceUrl } : {}) },
    });
  }
  if (org.plan !== updated.plan || org.subscriptionStatus !== updated.subscriptionStatus) {
    await db.auditEvent.create({ data: { orgId: org.id, actorId: null, action: 'PLAN_CHANGED', entityType: 'organisation', entityId: org.id, summary: `Plan ${PLAN_NAME[updated.plan as PlanCode] ?? updated.plan}${updated.billingCycle ? ` (${updated.billingCycle.toLowerCase()})` : ''}: subscription ${status.toLowerCase()}${updated.currentPeriodEnd ? `, paid until ${updated.currentPeriodEnd.toISOString().slice(0, 10)}` : ''}` } });
  }
  return updated;
}

export type { BillingCycle };
