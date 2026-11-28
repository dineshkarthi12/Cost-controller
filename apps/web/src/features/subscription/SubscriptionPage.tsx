import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, CreditCard, ExternalLink } from 'lucide-react';
import { PLAN_NAME, PRODUCT_NAME, type AccessReason, type BillingCycle, type PlanCode } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate, formatMoneyShort } from '../../lib/format';
import { tr } from '../../lib/i18n';
import { Badge, Button, Card, ConfirmDialog, ErrorState, LoadingBlock, ProgressBar, cx } from '../../components/ui';
import { Page, PageHeader } from '../../components/layout/AppShell';

interface Price {
  amount: number | null;
  available: boolean;
}
interface PlanCard {
  code: 'STARTER' | 'GROWTH' | 'ENTERPRISE';
  name: string;
  maxUsers: number | null;
  maxProjects: number | null;
  selfServe: boolean;
  prices: Record<BillingCycle, Price>;
}
export interface SubscriptionSummary {
  plan: PlanCode;
  billingCycle: BillingCycle | null;
  trialEndsAt: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  access: { mode: 'FULL' | 'READ_ONLY'; reason: AccessReason; until: string | null };
  limits: { maxUsers: number | null; maxProjects: number | null };
  usage: { users: number; projects: number };
  online: boolean;
  keyId: string | null;
  supportEmail: string | null;
  plans: PlanCard[];
  payments: Array<{ id: string; plan: string; billingCycle: string | null; amount: string; currency: string; status: string; paidAt: string; periodEnd: string | null; invoiceUrl: string | null }>;
}

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

/** Razorpay Checkout, loaded only when someone pays. */
function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not open the payment window. Check your connection and try again.'));
    document.body.append(s);
  });
}

const STATUS_TONE: Record<AccessReason, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = { UNLIMITED: 'success', ACTIVE: 'success', TRIAL: 'info', CANCELLING: 'warning', PAYMENT_DUE: 'warning', TRIAL_ENDED: 'danger', ENDED: 'danger' };
const STATUS_LABEL: Record<AccessReason, string> = { UNLIMITED: 'Active', ACTIVE: 'Active', TRIAL: 'Free trial', CANCELLING: 'Cancelled', PAYMENT_DUE: 'Payment due', TRIAL_ENDED: 'Trial ended', ENDED: 'Ended' };

function statusLine(s: SubscriptionSummary) {
  const until = s.access.until ? formatDate(s.access.until) : '';
  switch (s.access.reason) {
    case 'UNLIMITED':
      return 'No limits on users or projects.';
    case 'TRIAL':
      return `Free trial until ${until}.`;
    case 'TRIAL_ENDED':
      return 'Your free trial has ended. You can still view and download everything; choose a plan to add or change records.';
    case 'ACTIVE':
      return `Paid until ${until}; renews ${s.billingCycle === 'YEARLY' ? 'every year' : 'every month'}.`;
    case 'PAYMENT_DUE':
      return `The last renewal payment did not go through. Razorpay will try again; the plan keeps working until ${until}.`;
    case 'CANCELLING':
      return `Cancelled: the plan keeps working until ${until}, then turns read-only.`;
    default:
      return 'Your plan has ended. You can still view and download everything; renew your plan to add or change records.';
  }
}

function Usage({ label, used, max }: { label: string; used: number; max: number | null }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-muted">{tr(label)}</span>
        <span className="font-medium tabular-nums">{max === null ? `${used} / ${tr('Unlimited')}` : `${used} / ${max}`}</span>
      </div>
      {max !== null && <ProgressBar value={Math.min(100, (used / max) * 100)} tone={used >= max ? 'warning' : 'primary'} className="mt-1.5" label={`${label} ${used} / ${max}`} />}
    </div>
  );
}

export function SubscriptionPage() {
  const { can, me } = useAuth();
  const admin = can('settings.manage');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['subscription'], queryFn: () => api.get<SubscriptionSummary>('/subscription') });
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [cancelOpen, setCancelOpen] = useState(false);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['subscription'] }), qc.invalidateQueries({ queryKey: ['me'] })]);

  const verify = useMutation({
    mutationFn: (r: RazorpayResponse) => api.post<SubscriptionSummary>('/subscription/verify', r),
    onSuccess: async (s) => {
      toast.success(`Payment received. You are on the ${PLAN_NAME[s.plan]} plan.`);
      await refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'The payment could not be verified'),
  });
  const checkout = useMutation({
    mutationFn: async (plan: 'STARTER' | 'GROWTH') => {
      const c = await api.post<{ subscriptionId: string; keyId: string; company: string; prefill: Record<string, string | undefined> }>('/subscription/checkout', { plan, cycle });
      await loadCheckout();
      new window.Razorpay!({
        key: c.keyId,
        subscription_id: c.subscriptionId,
        name: PRODUCT_NAME,
        description: `${PLAN_NAME[plan]} plan, ${cycle === 'YEARLY' ? 'yearly' : 'monthly'} · ${c.company}`,
        prefill: c.prefill,
        theme: { color: '#0f2a5f' },
        handler: (r: RazorpayResponse) => verify.mutate(r),
      }).open();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not start the payment'),
  });
  const cancel = useMutation({
    mutationFn: () => api.post<SubscriptionSummary>('/subscription/cancel'),
    onSuccess: async () => {
      setCancelOpen(false);
      toast.success('Subscription cancelled');
      await refresh();
    },
  });

  if (q.isLoading) return <Page><LoadingBlock /></Page>;
  if (q.error || !q.data) return <Page><ErrorState error={q.error} onRetry={() => q.refetch()} /></Page>;
  const s = q.data;
  const running = ['ACTIVE', 'AUTHENTICATED', 'PENDING'].includes(s.subscriptionStatus ?? '');
  const agreed = s.plan === 'ENTERPRISE' || s.plan === 'STANDARD';

  return (
    <Page>
      <PageHeader title="Plan & billing" subtitle={`${me?.org.name ?? ''} · prices in rupees, GST extra`} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Current plan" className="lg:col-span-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-2xl font-semibold text-ink">{tr(PLAN_NAME[s.plan] ?? s.plan)}</span>
            <Badge tone={STATUS_TONE[s.access.reason]}>{tr(STATUS_LABEL[s.access.reason])}</Badge>
            {s.billingCycle && !agreed && <span className="text-sm text-muted">{tr(s.billingCycle === 'YEARLY' ? 'Yearly' : 'Monthly')}</span>}
          </div>
          <p className={cx('mt-2 text-sm', s.access.mode === 'READ_ONLY' ? 'font-medium text-red-700' : 'text-muted')}>{tr(statusLine(s))}</p>
          {admin && running && s.subscriptionStatus !== 'CANCELLED' && (
            <Button variant="ghost" className="mt-3" onClick={() => setCancelOpen(true)}>
              Cancel subscription
            </Button>
          )}
        </Card>
        <Card title="Usage">
          <div className="space-y-4">
            <Usage label="Users" used={s.usage.users} max={s.limits.maxUsers} />
            <Usage label="Live projects" used={s.usage.projects} max={s.limits.maxProjects} />
            <p className="text-xs text-muted">{tr('Tenders and completed or closed projects do not count.')}</p>
          </div>
        </Card>
      </div>

      {!agreed && (
        <section className="mt-6" aria-labelledby="plans-h">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="plans-h" className="text-base font-semibold text-ink">{tr('Choose a plan')}</h2>
            <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label={tr('Billing cycle')}>
              {(['MONTHLY', 'YEARLY'] as const).map((c) => (
                <button key={c} type="button" aria-pressed={cycle === c} onClick={() => setCycle(c)} className={cx('rounded-md px-3 py-1.5 text-sm font-medium', cycle === c ? 'bg-navy-900 text-white' : 'text-muted hover:text-ink')}>
                  {tr(c === 'MONTHLY' ? 'Monthly' : 'Yearly · 2 months free')}
                </button>
              ))}
            </div>
          </div>
          {!s.online && (
            <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {tr('Online payment is not set up yet. Contact us to choose a plan.')} {s.supportEmail && <a className="font-medium underline" href={`mailto:${s.supportEmail}`}>{s.supportEmail}</a>}
            </p>
          )}
          {!admin && <p className="mb-3 text-sm text-muted">{tr('Only an administrator can change the plan.')}</p>}
          <div className="grid gap-4 md:grid-cols-3">
            {s.plans.map((p) => {
              const price = p.prices[cycle];
              const current = s.plan === p.code && running;
              return (
                <div key={p.code} className={cx('card flex flex-col p-5', p.code === 'GROWTH' && 'ring-2 ring-brand-500')}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold text-ink">{tr(p.name)}</h3>
                    {p.code === 'GROWTH' && <Badge tone="info">{tr('Most popular')}</Badge>}
                  </div>
                  <p className="mt-2">
                    {price.amount !== null ? (
                      <>
                        <span className="text-2xl font-semibold tabular-nums text-ink">{formatMoneyShort(String(price.amount))}</span>
                        <span className="text-sm text-muted"> {tr(cycle === 'YEARLY' ? '/ year + GST' : '/ month + GST')}</span>
                      </>
                    ) : (
                      <span className="text-lg font-semibold text-ink">{tr('Price on request')}</span>
                    )}
                  </p>
                  <ul className="mt-4 flex-1 space-y-2 text-sm">
                    {[p.maxUsers === null ? 'Unlimited users' : `${p.maxUsers} users`, p.maxProjects === null ? 'Unlimited live projects' : `${p.maxProjects} live projects`, 'Unlimited tenders and estimates', 'Every module, Hindi, Tamil and Arabic', p.code === 'ENTERPRISE' ? 'Help moving your data in' : 'Email support'].map((f) => (
                      <li key={f} className="flex gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                        {tr(f)}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-5">
                    {current ? (
                      <Button variant="outline" className="w-full" disabled>
                        Your plan
                      </Button>
                    ) : p.selfServe ? (
                      <Button className="w-full" icon={<CreditCard className="h-4 w-4" />} disabled={!admin || !s.online || !price.available || running} loading={checkout.isPending && checkout.variables === p.code} onClick={() => checkout.mutate(p.code as 'STARTER' | 'GROWTH')}>
                        {`Choose ${p.name}`}
                      </Button>
                    ) : s.supportEmail ? (
                      <a className="flex h-10 w-full items-center justify-center rounded-lg border border-line text-sm font-medium text-ink hover:bg-surface" href={`mailto:${s.supportEmail}?subject=${encodeURIComponent(`Enterprise plan for ${me?.org.name ?? ''}`)}`}>
                        {tr('Contact us')}
                      </a>
                    ) : (
                      <p className="text-center text-sm text-muted">{tr('Ask us for a quote')}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {running && <p className="mt-3 text-xs text-muted">{tr('To change plan, cancel the current subscription; choose the new plan when the paid period ends.')}</p>}
        </section>
      )}

      <Card title="Payments" className="mt-6">
        {s.payments.length === 0 ? (
          <p className="text-sm text-muted">{tr('No payments yet.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start">
                  <th className="px-2 py-2 text-start">{tr('Date')}</th>
                  <th className="px-2 py-2 text-start">{tr('Plan')}</th>
                  <th className="px-2 py-2 text-end">{tr('Amount')}</th>
                  <th className="px-2 py-2 text-start">{tr('Paid until')}</th>
                  <th className="px-2 py-2 text-start">{tr('Invoice')}</th>
                </tr>
              </thead>
              <tbody>
                {s.payments.map((p) => (
                  <tr key={p.id} className="border-t border-line">
                    <td className="px-2 py-2">{formatDate(p.paidAt)}</td>
                    <td className="px-2 py-2">{tr(PLAN_NAME[p.plan as PlanCode] ?? p.plan)}{p.billingCycle ? ` · ${tr(p.billingCycle === 'YEARLY' ? 'Yearly' : 'Monthly')}` : ''}</td>
                    <td className="px-2 py-2 text-end tabular-nums">{formatMoneyShort(p.amount, p.currency)}</td>
                    <td className="px-2 py-2">{p.periodEnd ? formatDate(p.periodEnd) : '—'}</td>
                    <td className="px-2 py-2">
                      {p.invoiceUrl ? (
                        <a className="inline-flex items-center gap-1 text-brand-600 hover:underline" href={p.invoiceUrl} target="_blank" rel="noreferrer">
                          {tr('Open')} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </a>
                      ) : (
                        <span className="text-muted">{tr('Emailed by Razorpay')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel subscription?"
        message={`Renewal stops. The plan keeps working until ${s.currentPeriodEnd ? formatDate(s.currentPeriodEnd) : 'the end of the paid period'}, then the company turns read-only: everything can still be viewed and downloaded.`}
        confirmLabel="Cancel subscription"
        onConfirm={() => cancel.mutate()}
        loading={cancel.isPending}
      />
    </Page>
  );
}
