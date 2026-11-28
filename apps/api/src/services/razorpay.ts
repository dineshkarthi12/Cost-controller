/**
 * Razorpay over its REST API (no SDK). Configured only through environment variables:
 *   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and one Razorpay plan per plan and cycle:
 *   RAZORPAY_PLAN_STARTER_MONTHLY, RAZORPAY_PLAN_STARTER_YEARLY, RAZORPAY_PLAN_GROWTH_MONTHLY, RAZORPAY_PLAN_GROWTH_YEARLY.
 * Test keys (rzp_test_…) work the same way and charge nothing.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { BillingCycle, PaidPlanCode } from '@toprock/shared';
import { AppError } from '../lib/errors.js';

const API = 'https://api.razorpay.com/v1';

const env = () => ({
  keyId: process.env.RAZORPAY_KEY_ID?.trim() ?? '',
  keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() ?? '',
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() ?? '',
});

/** Razorpay plan id for a plan and cycle, or '' when not set. */
export function razorpayPlanId(plan: PaidPlanCode, cycle: BillingCycle) {
  return process.env[`RAZORPAY_PLAN_${plan}_${cycle}`]?.trim() ?? '';
}

/** The plan and cycle a Razorpay plan id stands for. */
export function planForRazorpayPlan(planId: string): { plan: PaidPlanCode; cycle: BillingCycle } | null {
  for (const plan of ['STARTER', 'GROWTH'] as const) for (const cycle of ['MONTHLY', 'YEARLY'] as const) if (planId && razorpayPlanId(plan, cycle) === planId) return { plan, cycle };
  return null;
}

/** Online payment works when the keys and at least one plan id are set. */
export function razorpayConfigured() {
  const e = env();
  return !!e.keyId && !!e.keySecret && (['STARTER', 'GROWTH'] as const).some((p) => razorpayPlanId(p, 'MONTHLY') || razorpayPlanId(p, 'YEARLY'));
}

export const razorpayKeyId = () => env().keyId;

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const { keyId, keySecret } = env();
  if (!keyId || !keySecret) throw new AppError(503, 'BILLING_NOT_CONFIGURED', 'Online payment is not set up yet');
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } } & T;
  if (!res.ok) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', `Razorpay: ${json.error?.description ?? `HTTP ${res.status}`}`);
  return json;
}

export interface RazorpaySubscription {
  id: string;
  plan_id: string;
  status: string; // created | authenticated | active | pending | halted | cancelled | completed | expired
  current_start: number | null;
  current_end: number | null;
  short_url?: string;
  notes?: Record<string, string>;
}

export interface RazorpayPayment {
  id: string;
  amount: number; // paise
  currency: string;
  status: string;
  invoice_id?: string | null;
  created_at: number;
}

export const createSubscription = (planId: string, cycle: BillingCycle, notes: Record<string, string>) =>
  // total_count: how many charges the mandate covers (10 years either way).
  call<RazorpaySubscription>('POST', '/subscriptions', { plan_id: planId, total_count: cycle === 'YEARLY' ? 10 : 120, customer_notify: 1, notes });

export const fetchSubscription = (id: string) => call<RazorpaySubscription>('GET', `/subscriptions/${encodeURIComponent(id)}`);

export const cancelSubscription = (id: string) => call<RazorpaySubscription>('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: 1 });

export const fetchInvoice = (id: string) => call<{ id: string; short_url?: string }>('GET', `/invoices/${encodeURIComponent(id)}`);

/** Amount of a Razorpay plan in rupees (what is really charged), cached for an hour. */
const planCache = new Map<string, { at: number; rupees: number }>();
export async function razorpayPlanAmount(planId: string): Promise<number | null> {
  const hit = planCache.get(planId);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.rupees;
  try {
    const p = await call<{ item: { amount: number } }>('GET', `/plans/${encodeURIComponent(planId)}`);
    const rupees = p.item.amount / 100;
    planCache.set(planId, { at: Date.now(), rupees });
    return rupees;
  } catch {
    return null;
  }
}

const sameHmac = (expected: string, given: string) => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Checkout's proof that the first payment of a subscription went through. */
export function verifyCheckoutSignature(paymentId: string, subscriptionId: string, signature: string) {
  const { keySecret } = env();
  return !!keySecret && sameHmac(createHmac('sha256', keySecret).update(`${paymentId}|${subscriptionId}`).digest('hex'), signature);
}

/** A webhook really comes from Razorpay (signed with the webhook secret over the raw body). */
export function verifyWebhookSignature(rawBody: Buffer, signature: string) {
  const { webhookSecret } = env();
  return !!webhookSecret && sameHmac(createHmac('sha256', webhookSecret).update(rawBody).digest('hex'), signature);
}
