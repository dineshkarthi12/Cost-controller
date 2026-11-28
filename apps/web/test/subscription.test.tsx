import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { SubscriptionSummary } from '../src/features/subscription/SubscriptionPage';

const can = vi.fn((p: string) => p === 'settings.manage');
vi.mock('../src/lib/auth', () => ({ useAuth: () => ({ can, me: { org: { name: 'Sri Balaji Builders' } } }) }));
const { SubscriptionPage } = await import('../src/features/subscription/SubscriptionPage');

const price = (amount: number | null, available: boolean) => ({ amount, available });
const base: SubscriptionSummary = {
  plan: 'TRIAL',
  billingCycle: null,
  trialEndsAt: '2026-12-12T00:00:00Z',
  subscriptionStatus: null,
  currentPeriodEnd: null,
  access: { mode: 'FULL', reason: 'TRIAL', until: '2026-12-12T00:00:00Z' },
  limits: { maxUsers: 20, maxProjects: 10 },
  usage: { users: 3, projects: 1 },
  online: true,
  keyId: 'rzp_test_key',
  supportEmail: 'sales@costcontrol.example',
  plans: [
    { code: 'STARTER', name: 'Starter', maxUsers: 5, maxProjects: 2, selfServe: true, prices: { MONTHLY: price(2999, true), YEARLY: price(29990, true) } },
    { code: 'GROWTH', name: 'Growth', maxUsers: 20, maxProjects: 10, selfServe: true, prices: { MONTHLY: price(7999, true), YEARLY: price(79990, false) } },
    { code: 'ENTERPRISE', name: 'Enterprise', maxUsers: null, maxProjects: null, selfServe: false, prices: { MONTHLY: price(null, false), YEARLY: price(null, false) } },
  ],
  payments: [],
};

function show(summary: SubscriptionSummary) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(summary), { status: 200, headers: { 'content-type': 'application/json' } }))));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <SubscriptionPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('Plan & billing', () => {
  it('shows the trial, usage against the limits and the three plans', async () => {
    show(base);
    expect(await screen.findByText(/Free trial until/)).toBeInTheDocument();
    expect(screen.getByText('3 / 20')).toBeInTheDocument();
    expect(screen.getByText('₹2,999')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose Starter' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', expect.stringContaining('mailto:sales@costcontrol.example'));
  });

  it('after the trial: says the company is read-only; without online payment the plans cannot be bought', async () => {
    show({ ...base, online: false, access: { mode: 'READ_ONLY', reason: 'TRIAL_ENDED', until: '2026-11-01T00:00:00Z' } });
    expect(await screen.findByText(/You can still view and download everything/)).toBeInTheDocument();
    expect(screen.getByText(/Online payment is not set up yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose Growth' })).toBeDisabled();
  });

  it('only administrators can choose', async () => {
    can.mockImplementation(() => false);
    show(base);
    expect(await screen.findByText('Only an administrator can change the plan.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose Starter' })).toBeDisabled();
  });
});
