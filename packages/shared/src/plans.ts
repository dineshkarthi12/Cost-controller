/**
 * Plans a company can be on, and what each allows. Prices are in rupees, before GST (18 % is added on the invoice).
 * The amount actually charged is the Razorpay plan's; these are shown when online payment is not set up.
 */
export type PlanCode = 'TRIAL' | 'STARTER' | 'GROWTH' | 'ENTERPRISE' | 'STANDARD';
export type PaidPlanCode = 'STARTER' | 'GROWTH';
export type BillingCycle = 'MONTHLY' | 'YEARLY';

export interface PlanDef {
  code: 'STARTER' | 'GROWTH' | 'ENTERPRISE';
  name: string;
  /** ₹ per month; null = priced on request. */
  monthly: number | null;
  /** ₹ per year (two months free); null = priced on request. */
  yearly: number | null;
  /** null = no limit */
  maxUsers: number | null;
  maxProjects: number | null;
  /** Can be bought online (Enterprise is agreed with the operator). */
  selfServe: boolean;
}

export const PLANS: PlanDef[] = [
  { code: 'STARTER', name: 'Starter', monthly: 2999, yearly: 29990, maxUsers: 5, maxProjects: 2, selfServe: true },
  { code: 'GROWTH', name: 'Growth', monthly: 7999, yearly: 79990, maxUsers: 20, maxProjects: 10, selfServe: true },
  { code: 'ENTERPRISE', name: 'Enterprise', monthly: null, yearly: null, maxUsers: null, maxProjects: null, selfServe: false },
];

export const PLAN_NAME: Record<PlanCode, string> = { TRIAL: 'Free trial', STARTER: 'Starter', GROWTH: 'Growth', ENTERPRISE: 'Enterprise', STANDARD: 'Standard' };

/** Users and live projects (planning, active, on hold) a plan allows; tenders do not count. */
export function planLimits(plan: string): { maxUsers: number | null; maxProjects: number | null } {
  if (plan === 'TRIAL') return { maxUsers: 20, maxProjects: 10 }; // the trial tries Growth
  const p = PLANS.find((x) => x.code === plan);
  return p ? { maxUsers: p.maxUsers, maxProjects: p.maxProjects } : { maxUsers: null, maxProjects: null };
}

/** Project statuses that count towards the plan's project limit. */
export const LIVE_PROJECT_STATUSES = ['PLANNING', 'ACTIVE', 'ON_HOLD'];

/** Days a paid plan keeps working after a renewal payment fails, while Razorpay retries. */
export const PAYMENT_GRACE_DAYS = 3;

export interface OrgBilling {
  plan: string;
  trialEndsAt: Date | string | null;
  subscriptionStatus?: string | null;
  currentPeriodEnd?: Date | string | null;
}

export type AccessReason = 'UNLIMITED' | 'TRIAL' | 'TRIAL_ENDED' | 'ACTIVE' | 'PAYMENT_DUE' | 'CANCELLING' | 'ENDED';

/**
 * Whether a company can add and change records (FULL) or only view and download them (READ_ONLY).
 * A paid plan works until the end of the period paid for, plus a few days while a failed renewal is retried.
 */
export function orgAccess(o: OrgBilling, now = new Date()): { mode: 'FULL' | 'READ_ONLY'; reason: AccessReason; until: Date | null } {
  const at = (v: Date | string | null | undefined) => (v ? new Date(v) : null);
  if (o.plan === 'STANDARD' || o.plan === 'ENTERPRISE') return { mode: 'FULL', reason: 'UNLIMITED', until: null };
  if (o.plan === 'TRIAL') {
    const end = at(o.trialEndsAt);
    return end && now < end ? { mode: 'FULL', reason: 'TRIAL', until: end } : { mode: 'READ_ONLY', reason: 'TRIAL_ENDED', until: end };
  }
  const end = at(o.currentPeriodEnd);
  const status = o.subscriptionStatus ?? '';
  if (end && now < end) return { mode: 'FULL', reason: status === 'CANCELLED' ? 'CANCELLING' : status === 'ACTIVE' ? 'ACTIVE' : 'PAYMENT_DUE', until: end };
  const grace = end ? new Date(end.getTime() + PAYMENT_GRACE_DAYS * 86_400_000) : null;
  if (grace && now < grace && (status === 'ACTIVE' || status === 'PENDING')) return { mode: 'FULL', reason: 'PAYMENT_DUE', until: grace };
  return { mode: 'READ_ONLY', reason: 'ENDED', until: end };
}

/** The plan and cycle written into a Razorpay subscription's notes, read back safely. */
export function planForRazorpayPlanCode(plan?: string, cycle?: string): { plan: PaidPlanCode; cycle: BillingCycle } | null {
  return (plan === 'STARTER' || plan === 'GROWTH') && (cycle === 'MONTHLY' || cycle === 'YEARLY') ? { plan, cycle } : null;
}
