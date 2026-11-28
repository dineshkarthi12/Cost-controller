import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';

const me = { platformAdmin: true, org: { id: 'own' } };
vi.mock('../src/lib/auth', () => ({ useAuth: () => ({ me }) }));
const { PlatformPage } = await import('../src/features/platform/PlatformPages');

const overview = { companies: 3, onTrial: 1, trialEnded: 1, paying: 1, paymentDue: 0, planEnded: 0, unlimited: 0, suspended: 0, signups30: 3, trialsEndingIn7: 1, byPlan: {}, mrr: 7999, received30: '9438.82', payments30: 1 };
const row = (name: string, status: string, plan: string) => ({ id: name, code: name.toUpperCase().slice(0, 6), name, isDemo: false, plan, status, trialEndsAt: '2026-12-12T00:00:00Z', billingCycle: null, subscriptionStatus: null, razorpaySubscriptionId: null, currentPeriodEnd: null, suspendedAt: null, suspendedReason: null, createdAt: '2026-11-28T00:00:00Z', users: 2, liveProjects: 1, lastActiveAt: null, paidTotal: '0', monthlyValue: 0 });

function show() {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(url.startsWith('/api/platform/overview') ? overview : { items: [row('Kaveri Constructions', 'ACTIVE', 'GROWTH'), row('Nila Interiors', 'TRIAL_ENDED', 'TRIAL')], total: 2, page: 1, pageSize: 25 }), { status: 200, headers: { 'content-type': 'application/json' } }))));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlatformPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
afterEach(() => vi.unstubAllGlobals());

describe('Platform console', () => {
  it('shows the totals and every company with its plan and status', async () => {
    show();
    expect(await screen.findByText('₹7,999')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Kaveri Constructions' })).toHaveAttribute('href', '/platform/companies/Kaveri Constructions');
    expect(screen.getAllByText('Paying').length).toBeGreaterThan(1); // the badge, besides the filter
    expect(screen.getAllByText('Trial ended').length).toBeGreaterThan(0);
  });

  it('is not shown to people who do not run the service', async () => {
    me.platformAdmin = false;
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PlatformPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('Page not found')).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
    me.platformAdmin = true;
  });
});
