import { describe, expect, it } from 'vitest';
import { orgAccess, planLimits } from '../src/plans';

const now = new Date('2026-12-10T10:00:00Z');
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);

describe('plan access', () => {
  it('companies set up by the operator and Enterprise are never limited', () => {
    expect(orgAccess({ plan: 'STANDARD', trialEndsAt: null }, now)).toMatchObject({ mode: 'FULL', reason: 'UNLIMITED' });
    expect(orgAccess({ plan: 'ENTERPRISE', trialEndsAt: null }, now).mode).toBe('FULL');
    expect(planLimits('STANDARD')).toEqual({ maxUsers: null, maxProjects: null });
  });

  it('a trial works until it ends, then turns read-only', () => {
    expect(orgAccess({ plan: 'TRIAL', trialEndsAt: days(1) }, now)).toMatchObject({ mode: 'FULL', reason: 'TRIAL' });
    expect(orgAccess({ plan: 'TRIAL', trialEndsAt: days(-1) }, now)).toMatchObject({ mode: 'READ_ONLY', reason: 'TRIAL_ENDED' });
    expect(planLimits('TRIAL')).toEqual({ maxUsers: 20, maxProjects: 10 });
  });

  it('a paid plan works for the period paid, plus 3 days while a failed renewal is retried', () => {
    expect(orgAccess({ plan: 'STARTER', trialEndsAt: null, subscriptionStatus: 'ACTIVE', currentPeriodEnd: days(5) }, now)).toMatchObject({ mode: 'FULL', reason: 'ACTIVE' });
    expect(orgAccess({ plan: 'STARTER', trialEndsAt: null, subscriptionStatus: 'PENDING', currentPeriodEnd: days(-2) }, now)).toMatchObject({ mode: 'FULL', reason: 'PAYMENT_DUE' });
    expect(orgAccess({ plan: 'STARTER', trialEndsAt: null, subscriptionStatus: 'PENDING', currentPeriodEnd: days(-4) }, now).mode).toBe('READ_ONLY');
    expect(orgAccess({ plan: 'STARTER', trialEndsAt: null, subscriptionStatus: 'HALTED', currentPeriodEnd: days(-1) }, now).mode).toBe('READ_ONLY');
  });

  it('a cancelled plan works until the end of the period already paid', () => {
    expect(orgAccess({ plan: 'GROWTH', trialEndsAt: null, subscriptionStatus: 'CANCELLED', currentPeriodEnd: days(10) }, now)).toMatchObject({ mode: 'FULL', reason: 'CANCELLING' });
    expect(orgAccess({ plan: 'GROWTH', trialEndsAt: null, subscriptionStatus: 'CANCELLED', currentPeriodEnd: days(-1) }, now)).toMatchObject({ mode: 'READ_ONLY', reason: 'ENDED' });
    expect(planLimits('STARTER')).toEqual({ maxUsers: 5, maxProjects: 2 });
  });
});
