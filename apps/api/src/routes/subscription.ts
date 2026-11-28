/**
 * The company's plan: what it is on, what it uses, paying online with Razorpay, and cancelling.
 * Everyone signed in may see it; changing it needs settings.manage.
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { PLANS, orgAccess, planLimits, type BillingCycle, type PaidPlanCode } from '@toprock/shared';
import { prisma, transaction } from '../lib/prisma.js';
import { parseBody } from '../lib/http.js';
import { badRequest, conflict, forbidden, validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { assertCan } from '../services/access.js';
import { audit } from '../services/audit.js';
import { applySubscription, orgBilling, usage } from '../services/plan.js';
import {
  cancelSubscription,
  createSubscription,
  fetchSubscription,
  razorpayConfigured,
  razorpayKeyId,
  razorpayPlanAmount,
  razorpayPlanId,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  type RazorpayPayment,
  type RazorpaySubscription,
} from '../services/razorpay.js';
import { logger } from '../lib/logger.js';

export const subscriptionRouter = Router();

async function summary(orgId: string) {
  const org = await orgBilling(prisma, orgId);
  const online = razorpayConfigured();
  const plans = await Promise.all(
    PLANS.map(async (p) => {
      const price = async (cycle: BillingCycle, fallback: number | null) => {
        if (!p.selfServe) return { amount: fallback, available: false };
        const id = razorpayPlanId(p.code as PaidPlanCode, cycle);
        if (!online || !id) return { amount: fallback, available: false };
        return { amount: (await razorpayPlanAmount(id)) ?? fallback, available: true };
      };
      return { ...p, prices: { MONTHLY: await price('MONTHLY', p.monthly), YEARLY: await price('YEARLY', p.yearly) } };
    }),
  );
  const payments = await prisma.subscriptionPayment.findMany({ where: { orgId }, orderBy: { paidAt: 'desc' }, take: 24, select: { id: true, plan: true, billingCycle: true, amount: true, currency: true, status: true, paidAt: true, periodEnd: true, invoiceUrl: true } });
  return {
    plan: org.plan,
    billingCycle: org.billingCycle,
    trialEndsAt: org.trialEndsAt,
    subscriptionStatus: org.subscriptionStatus,
    currentPeriodEnd: org.currentPeriodEnd,
    access: orgAccess(org),
    limits: planLimits(org.plan),
    usage: await usage(prisma, orgId),
    online,
    keyId: online ? razorpayKeyId() : null,
    supportEmail: process.env.SUPPORT_EMAIL?.trim() || null,
    plans,
    payments,
  };
}

subscriptionRouter.get('/', async (req, res) => {
  res.json(await summary(ctxOf(req).orgId));
});

/** Starts a Razorpay subscription; the page then opens Razorpay Checkout with its id. */
subscriptionRouter.post('/checkout', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'settings.manage');
  const { plan, cycle } = parseBody(z.object({ plan: z.enum(['STARTER', 'GROWTH']), cycle: z.enum(['MONTHLY', 'YEARLY']) }), req.body);
  if (!razorpayConfigured()) throw forbidden('Online payment is not set up yet. Contact us to choose a plan.');
  const planId = razorpayPlanId(plan, cycle);
  if (!planId) throw badRequest(`The ${plan.toLowerCase()} plan cannot be paid ${cycle.toLowerCase()} online yet`);
  const org = await orgBilling(prisma, ctx.orgId);
  if (['ACTIVE', 'AUTHENTICATED', 'PENDING'].includes(org.subscriptionStatus ?? '') && org.razorpaySubscriptionId)
    throw conflict('This company already has a running subscription. Cancel it first; the new plan can start when the paid period ends.');
  if (org.plan === 'ENTERPRISE' || org.plan === 'STANDARD') throw conflict('This company is on a plan agreed with us; it does not pay online.');
  // Moving to a smaller plan must not leave more users or projects than it allows.
  const limits = planLimits(plan);
  const used = await usage(prisma, ctx.orgId);
  if (limits.maxUsers !== null && used.users > limits.maxUsers) throw validationError(`This plan allows ${limits.maxUsers} users and the company has ${used.users}. Deactivate some users first.`);
  if (limits.maxProjects !== null && used.projects > limits.maxProjects) throw validationError(`This plan allows ${limits.maxProjects} live projects and the company has ${used.projects}. Complete or close some first.`);
  const sub = await createSubscription(planId, cycle, { orgId: ctx.orgId, plan, cycle });
  await prisma.organisation.update({ where: { id: ctx.orgId }, data: { razorpaySubscriptionId: sub.id, subscriptionStatus: sub.status.toUpperCase() } });
  await audit(prisma, ctx, { action: 'SUBSCRIPTION_STARTED', entityType: 'organisation', entityId: ctx.orgId, summary: `Checkout started: ${plan.toLowerCase()} plan, ${cycle.toLowerCase()} (${sub.id})` });
  const me = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { name: true, email: true, phone: true } });
  res.status(201).json({ subscriptionId: sub.id, keyId: razorpayKeyId(), company: org.name, prefill: { name: me.name, email: me.email, contact: me.phone ?? undefined } });
});

/** Checkout's success callback: verify Razorpay's signature, then read the subscription back from Razorpay. */
subscriptionRouter.post('/verify', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'settings.manage');
  const b = parseBody(z.object({ razorpay_payment_id: z.string().min(5).max(64), razorpay_subscription_id: z.string().min(5).max(64), razorpay_signature: z.string().min(10).max(200) }), req.body);
  const org = await orgBilling(prisma, ctx.orgId);
  if (org.razorpaySubscriptionId !== b.razorpay_subscription_id) throw badRequest('This payment is for another subscription');
  if (!verifyCheckoutSignature(b.razorpay_payment_id, b.razorpay_subscription_id, b.razorpay_signature)) throw badRequest('The payment could not be verified');
  const sub = await fetchSubscription(b.razorpay_subscription_id);
  await transaction((tx) => applySubscription(tx, sub));
  res.json(await summary(ctx.orgId));
});

/** Stops renewal; the plan keeps working until the end of the period already paid. */
subscriptionRouter.post('/cancel', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'settings.manage');
  const org = await orgBilling(prisma, ctx.orgId);
  if (!org.razorpaySubscriptionId || !['ACTIVE', 'AUTHENTICATED', 'PENDING'].includes(org.subscriptionStatus ?? '')) throw conflict('There is no running subscription to cancel');
  const sub = await cancelSubscription(org.razorpaySubscriptionId);
  // Razorpay keeps it "active" until the cycle ends; record the cancellation now so the page says so.
  await prisma.organisation.update({ where: { id: ctx.orgId }, data: { subscriptionStatus: 'CANCELLED', ...(sub.current_end ? { currentPeriodEnd: new Date(sub.current_end * 1000) } : {}) } });
  await audit(prisma, ctx, { action: 'SUBSCRIPTION_CANCELLED', entityType: 'organisation', entityId: ctx.orgId, summary: 'Subscription cancelled; the plan works until the end of the paid period' });
  res.json(await summary(ctx.orgId));
});

/**
 * Razorpay webhook (no sign-in): subscription.activated, .charged, .pending, .halted, .cancelled, .completed.
 * Mounted before the JSON body parser, because the signature covers the raw body.
 */
export const razorpayWebhook = [
  express.raw({ type: '*/*', limit: '1mb' }),
  async (req: express.Request, res: express.Response) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyWebhookSignature(raw, req.get('x-razorpay-signature') ?? '')) return res.status(400).json({ error: { code: 'BAD_SIGNATURE', message: 'Invalid signature' } });
    const evt = JSON.parse(raw.toString('utf8')) as { event: string; payload?: { subscription?: { entity: RazorpaySubscription }; payment?: { entity: RazorpayPayment } } };
    const eventId = req.get('x-razorpay-event-id') ?? `${evt.event}:${evt.payload?.subscription?.entity.id}:${evt.payload?.payment?.entity.id ?? ''}`;
    if (await prisma.billingEvent.findUnique({ where: { id: eventId } })) return res.json({ ok: true, duplicate: true });
    const sub = evt.payload?.subscription?.entity;
    let orgId: string | null = null;
    if (sub && evt.event.startsWith('subscription.')) {
      const out = await transaction((tx) => applySubscription(tx, sub, evt.payload?.payment?.entity ?? null));
      orgId = out?.id ?? null;
    }
    await prisma.billingEvent.create({ data: { id: eventId, event: evt.event, orgId } });
    logger.info({ event: evt.event, orgId }, 'Razorpay webhook');
    res.json({ ok: true });
  },
];
