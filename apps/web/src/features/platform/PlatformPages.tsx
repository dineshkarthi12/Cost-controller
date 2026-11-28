/** Platform console: the companies using the service, their plans and usage, and the operator's actions. */
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Building2, CalendarClock, CreditCard, IndianRupee, PauseCircle, PlayCircle, Search, UserPlus } from 'lucide-react';
import { PLAN_NAME, type PlanCode } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate, formatDateTime, formatMoneyShort, relativeTime } from '../../lib/format';
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, KpiCard, LoadingBlock, Pagination, Select, cx } from '../../components/ui';
import { Page, PageHeader } from '../../components/layout/AppShell';

type Status = 'UNLIMITED' | 'TRIAL' | 'TRIAL_ENDED' | 'ACTIVE' | 'PAYMENT_DUE' | 'CANCELLING' | 'ENDED' | 'SUSPENDED';
interface CompanyRow {
  id: string;
  code: string;
  name: string;
  isDemo: boolean;
  plan: PlanCode;
  status: Status;
  trialEndsAt: string | null;
  billingCycle: string | null;
  subscriptionStatus: string | null;
  razorpaySubscriptionId: string | null;
  currentPeriodEnd: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
  createdAt: string;
  users: number;
  liveProjects: number;
  lastActiveAt: string | null;
  paidTotal: string;
  monthlyValue: number;
}
interface CompanyDetail extends CompanyRow {
  usersByStatus: Record<string, number>;
  projectsByStatus: Record<string, number>;
  admins: Array<{ id: string; name: string; email: string; phone: string | null; status: string; lastLoginAt: string | null; mfaEnabled: boolean }>;
  payments: Array<{ id: string; razorpayPaymentId: string; plan: string; billingCycle: string | null; amount: string; status: string; paidAt: string; periodEnd: string | null; invoiceUrl: string | null }>;
  history: Array<{ id: string; action: string; summary: string | null; createdAt: string }>;
}
interface Overview {
  companies: number;
  onTrial: number;
  trialEnded: number;
  paying: number;
  paymentDue: number;
  planEnded: number;
  unlimited: number;
  suspended: number;
  signups30: number;
  trialsEndingIn7: number;
  byPlan: Record<string, number>;
  mrr: number;
  received30: string;
  payments30: number;
}

const STATUS: Record<Status, { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }> = {
  UNLIMITED: { label: 'Unlimited', tone: 'neutral' },
  TRIAL: { label: 'On trial', tone: 'info' },
  TRIAL_ENDED: { label: 'Trial ended', tone: 'danger' },
  ACTIVE: { label: 'Paying', tone: 'success' },
  PAYMENT_DUE: { label: 'Payment due', tone: 'warning' },
  CANCELLING: { label: 'Cancelled', tone: 'warning' },
  ENDED: { label: 'Plan ended', tone: 'danger' },
  SUSPENDED: { label: 'Suspended', tone: 'danger' },
};
const StatusBadge = ({ s }: { s: Status }) => <Badge tone={STATUS[s].tone}>{STATUS[s].label}</Badge>;

/** Trial end, paid-until or nothing, for the table. */
function untilText(c: CompanyRow) {
  if (c.status === 'SUSPENDED') return c.suspendedAt ? `since ${formatDate(c.suspendedAt)}` : '';
  if (c.plan === 'TRIAL') return c.trialEndsAt ? `trial ${c.status === 'TRIAL' ? 'ends' : 'ended'} ${formatDate(c.trialEndsAt)}` : '';
  if (c.currentPeriodEnd && (c.plan === 'STARTER' || c.plan === 'GROWTH')) return `paid until ${formatDate(c.currentPeriodEnd)}`;
  return '';
}

function Forbidden() {
  return (
    <Page>
      <EmptyState title="Page not found" description="This page does not exist." />
    </Page>
  );
}

export function PlatformPage() {
  const { me } = useAuth();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [page, setPage] = useState(1);
  const ov = useQuery({ queryKey: ['platform', 'overview'], queryFn: () => api.get<Overview>('/platform/overview'), enabled: !!me?.platformAdmin });
  const list = useQuery({ queryKey: ['platform', 'companies', q, status, plan, page], queryFn: () => api.get<{ items: CompanyRow[]; total: number; page: number; pageSize: number }>('/platform/companies', { q, status, plan, page, pageSize: 25 }), enabled: !!me?.platformAdmin });
  if (!me?.platformAdmin) return <Forbidden />;
  const o = ov.data;
  const filter = (s: string) => () => {
    setStatus(s);
    setPage(1);
  };
  return (
    <Page>
      <PageHeader title="Platform console" subtitle="Every company using the service: plans, usage and payments. Business records of companies are not shown here." />
      {ov.error ? (
        <ErrorState error={ov.error} onRetry={() => ov.refetch()} />
      ) : !o ? (
        <LoadingBlock rows={2} />
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Companies" value={o.companies} icon={<Building2 className="h-5 w-5" />} sub={`${o.signups30} signed up in 30 days`} />
          <KpiCard label="Monthly revenue (list prices)" value={formatMoneyShort(String(o.mrr))} icon={<IndianRupee className="h-5 w-5" />} tone="success" sub={`${o.paying} paying · ${formatMoneyShort(o.received30)} received in 30 days`} />
          <KpiCard label="On trial" value={o.onTrial} icon={<CalendarClock className="h-5 w-5" />} tone="primary" sub={`${o.trialsEndingIn7} end within 7 days`} />
          <KpiCard label="Need attention" value={o.trialEnded + o.paymentDue + o.planEnded} icon={<AlertTriangle className="h-5 w-5" />} tone={o.trialEnded + o.paymentDue + o.planEnded ? 'warning' : 'neutral'} sub={`${o.trialEnded} trial ended · ${o.paymentDue} payment due · ${o.planEnded} plan ended · ${o.suspended} suspended`} />
        </div>
      )}

      <Card className="mt-4" bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input className="ps-8" placeholder="Search company name or code" aria-label="Search company name or code" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          </div>
          <div className="w-full sm:w-44">
            <Select aria-label="Status" value={status} onChange={(e) => filter(e.target.value)()} options={[{ value: '', label: 'All statuses' }, ...(Object.keys(STATUS) as Status[]).map((s) => ({ value: s, label: STATUS[s].label }))]} />
          </div>
          <div className="w-full sm:w-44">
            <Select aria-label="Plan" value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }} options={[{ value: '', label: 'All plans' }, ...(['TRIAL', 'STARTER', 'GROWTH', 'ENTERPRISE', 'STANDARD'] as PlanCode[]).map((p) => ({ value: p, label: PLAN_NAME[p] }))]} />
          </div>
        </div>
        {o && (
          <div className="flex flex-wrap gap-1.5 border-b border-line px-3 py-2 text-xs">
            {[['', 'All', o.companies], ['TRIAL', 'On trial', o.onTrial], ['TRIAL_ENDED', 'Trial ended', o.trialEnded], ['ACTIVE', 'Paying', o.paying - o.paymentDue], ['PAYMENT_DUE', 'Payment due', o.paymentDue], ['SUSPENDED', 'Suspended', o.suspended]].map(([s, label, n]) => (
              <button key={String(s)} type="button" onClick={filter(String(s))} aria-pressed={status === s} className={cx('rounded-full border px-2.5 py-1', status === s ? 'border-navy-900 bg-navy-900 text-white' : 'border-line text-muted hover:text-ink')}>
                {label} · {n}
              </button>
            ))}
          </div>
        )}
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data ? (
          <LoadingBlock />
        ) : list.data.items.length === 0 ? (
          <EmptyState title="No companies match" description="Try clearing the filters." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="px-3 py-2 text-start">Company</th>
                    <th className="px-3 py-2 text-start">Plan</th>
                    <th className="px-3 py-2 text-start">Status</th>
                    <th className="px-3 py-2 text-end">Users</th>
                    <th className="px-3 py-2 text-end">Live projects</th>
                    <th className="px-3 py-2 text-start">Last sign-in</th>
                    <th className="px-3 py-2 text-end">Paid so far</th>
                    <th className="px-3 py-2 text-start">Signed up</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((c) => (
                    <tr key={c.id} className="border-t border-line hover:bg-surface">
                      <td className="px-3 py-2">
                        <Link to={`/platform/companies/${c.id}`} className="font-medium text-brand-600 hover:underline">
                          {c.name}
                        </Link>
                        <span className="block text-xs text-muted">{c.code}{c.isDemo ? ' · demo' : ''}</span>
                      </td>
                      <td className="px-3 py-2">{PLAN_NAME[c.plan] ?? c.plan}{c.billingCycle && (c.plan === 'STARTER' || c.plan === 'GROWTH') ? <span className="text-xs text-muted"> · {c.billingCycle.toLowerCase()}</span> : null}</td>
                      <td className="px-3 py-2">
                        <StatusBadge s={c.status} />
                        <span className="block text-xs text-muted">{untilText(c)}</span>
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums">{c.users}</td>
                      <td className="px-3 py-2 text-end tabular-nums">{c.liveProjects}</td>
                      <td className="px-3 py-2 text-muted">{c.lastActiveAt ? relativeTime(c.lastActiveAt) : 'never'}</td>
                      <td className="px-3 py-2 text-end tabular-nums">{formatMoneyShort(c.paidTotal)}</td>
                      <td className="px-3 py-2 text-muted">{formatDate(c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </Page>
  );
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function SetPlanDialog({ c, open, onOpenChange }: { c: CompanyDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [plan, setPlan] = useState<PlanCode>(c.plan === 'STANDARD' ? 'ENTERPRISE' : c.plan);
  const [until, setUntil] = useState(inDays(30));
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>((c.billingCycle as 'MONTHLY' | 'YEARLY') ?? 'MONTHLY');
  const dated = plan === 'TRIAL' || plan === 'STARTER' || plan === 'GROWTH';
  const m = useMutation({
    mutationFn: () => api.post<CompanyDetail>(`/platform/companies/${c.id}/plan`, { plan, until: dated ? until : null, cycle: plan === 'STARTER' || plan === 'GROWTH' ? cycle : null }),
    onSuccess: () => {
      toast.success('Plan updated');
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Set plan · ${c.name}`}
      description="For Enterprise deals, payments by bank transfer, or a longer trial. Written to the company's audit trail."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate()} loading={m.isPending}>
            Save plan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Plan" htmlFor="pl-plan">
          <Select id="pl-plan" value={plan} onChange={(e) => setPlan(e.target.value as PlanCode)} options={(['TRIAL', 'STARTER', 'GROWTH', 'ENTERPRISE', 'STANDARD'] as PlanCode[]).map((p) => ({ value: p, label: PLAN_NAME[p] }))} />
        </Field>
        {dated && (
          <Field label={plan === 'TRIAL' ? 'Trial ends on' : 'Paid until'} htmlFor="pl-until" help="The plan works to the end of this day (India time).">
            <Input id="pl-until" type="date" min={inDays(0)} value={until} onChange={(e) => setUntil(e.target.value)} />
          </Field>
        )}
        {(plan === 'STARTER' || plan === 'GROWTH') && (
          <Field label="Billing cycle" htmlFor="pl-cycle">
            <Select id="pl-cycle" value={cycle} onChange={(e) => setCycle(e.target.value as 'MONTHLY' | 'YEARLY')} options={[{ value: 'MONTHLY', label: 'Monthly' }, { value: 'YEARLY', label: 'Yearly' }]} />
          </Field>
        )}
        {c.razorpaySubscriptionId && ['ACTIVE', 'PENDING', 'AUTHENTICATED'].includes(c.subscriptionStatus ?? '') && (
          <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">This company pays through Razorpay ({c.razorpaySubscriptionId}). Its next renewal will set the plan again from Razorpay.</p>
        )}
        {m.error instanceof Error && <p className="text-sm text-red-700" role="alert">{m.error.message}</p>}
      </div>
    </Dialog>
  );
}

export function PlatformCompanyPage() {
  const { me } = useAuth();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const [planOpen, setPlanOpen] = useState(false);
  const [suspendOpen, setSuspendOpen] = useState(false);
  const q = useQuery({ queryKey: ['platform', 'company', id], queryFn: () => api.get<CompanyDetail>(`/platform/companies/${id}`), enabled: !!me?.platformAdmin });
  const done = (msg: string) => () => {
    toast.success(msg);
    setSuspendOpen(false);
    void qc.invalidateQueries({ queryKey: ['platform'] });
  };
  const suspend = useMutation({ mutationFn: (reason: string) => api.post(`/platform/companies/${id}/suspend`, { reason }), onSuccess: done('Company suspended; its people were signed out') });
  const reactivate = useMutation({ mutationFn: () => api.post(`/platform/companies/${id}/reactivate`), onSuccess: done('Company reactivated') });
  if (!me?.platformAdmin) return <Forbidden />;
  if (q.error) return <Page><ErrorState error={q.error} onRetry={() => q.refetch()} /></Page>;
  if (!q.data) return <Page><LoadingBlock /></Page>;
  const c = q.data;
  const own = c.id === me.org.id;
  return (
    <Page>
      <PageHeader
        title={c.name}
        subtitle={`${c.code} · signed up ${formatDate(c.createdAt)}${c.isDemo ? ' · demo company' : ''}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={<CreditCard className="h-4 w-4" />} onClick={() => setPlanOpen(true)}>
              Set plan
            </Button>
            {c.status === 'SUSPENDED' ? (
              <Button icon={<PlayCircle className="h-4 w-4" />} onClick={() => reactivate.mutate()} loading={reactivate.isPending}>
                Reactivate
              </Button>
            ) : (
              <Button variant="danger" icon={<PauseCircle className="h-4 w-4" />} onClick={() => setSuspendOpen(true)} disabled={own} title={own ? 'You cannot suspend your own company' : undefined}>
                Suspend
              </Button>
            )}
          </div>
        }
      />
      <p className="-mt-2 mb-4 text-sm">
        <Link to="/platform" className="text-brand-600 hover:underline">
          ← All companies
        </Link>
      </p>
      {c.status === 'SUSPENDED' && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">Suspended {c.suspendedAt ? formatDateTime(c.suspendedAt) : ''}: {c.suspendedReason}. Nobody in this company can sign in.</p>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Plan">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xl font-semibold">{PLAN_NAME[c.plan] ?? c.plan}</span>
            <StatusBadge s={c.status} />
          </div>
          <dl className="mt-3 space-y-1.5 text-sm">
            {[
              ['Trial ends', c.trialEndsAt && c.plan === 'TRIAL' ? formatDate(c.trialEndsAt) : null],
              ['Paid until', c.currentPeriodEnd ? formatDate(c.currentPeriodEnd) : null],
              ['Billing cycle', c.billingCycle ? c.billingCycle.toLowerCase() : null],
              ['Razorpay', c.razorpaySubscriptionId ? `${c.razorpaySubscriptionId} (${(c.subscriptionStatus ?? '').toLowerCase()})` : null],
              ['Worth per month', c.monthlyValue ? formatMoneyShort(String(Math.round(c.monthlyValue))) : null],
              ['Paid so far', formatMoneyShort(c.paidTotal)],
            ]
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-end font-medium">{v}</dd>
                </div>
              ))}
          </dl>
        </Card>
        <Card title="Usage">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-muted">Users (active + invited)</dt><dd className="font-medium tabular-nums">{c.users}</dd></div>
            {Object.entries(c.usersByStatus).map(([s, n]) => (
              <div key={s} className="flex justify-between ps-3 text-xs"><dt className="text-muted">{s.toLowerCase()}</dt><dd className="tabular-nums">{n}</dd></div>
            ))}
            <div className="flex justify-between pt-2"><dt className="text-muted">Live projects</dt><dd className="font-medium tabular-nums">{c.liveProjects}</dd></div>
            {Object.entries(c.projectsByStatus).map(([s, n]) => (
              <div key={s} className="flex justify-between ps-3 text-xs"><dt className="text-muted">{s.toLowerCase().replace('_', ' ')}</dt><dd className="tabular-nums">{n}</dd></div>
            ))}
            <div className="flex justify-between pt-2"><dt className="text-muted">Last sign-in</dt><dd>{c.lastActiveAt ? relativeTime(c.lastActiveAt) : 'never'}</dd></div>
          </dl>
        </Card>
        <Card title="Administrators" subtitle="Who to contact at this company">
          <ul className="space-y-3 text-sm">
            {c.admins.map((a) => (
              <li key={a.id}>
                <span className="font-medium">{a.name}</span>
                {a.status !== 'ACTIVE' && <Badge tone="neutral" className="ms-2">{a.status.toLowerCase()}</Badge>}
                <a className="block text-brand-600 hover:underline" href={`mailto:${a.email}`}>{a.email}</a>
                {a.phone && <a className="block text-muted hover:underline" href={`tel:${a.phone.replace(/\s/g, '')}`}>{a.phone}</a>}
                <span className="block text-xs text-muted">{a.lastLoginAt ? `signed in ${relativeTime(a.lastLoginAt)}` : 'never signed in'}{a.mfaEnabled ? ' · two-step on' : ''}</span>
              </li>
            ))}
            {c.admins.length === 0 && <li className="text-muted">No administrator</li>}
          </ul>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Payments">
          {c.payments.length === 0 ? (
            <p className="text-sm text-muted">No payments yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="py-1.5 text-start">Date</th>
                  <th className="py-1.5 text-start">Plan</th>
                  <th className="py-1.5 text-end">Amount</th>
                  <th className="py-1.5 text-start ps-3">Razorpay</th>
                </tr>
              </thead>
              <tbody>
                {c.payments.map((p) => (
                  <tr key={p.id} className="border-t border-line">
                    <td className="py-1.5">{formatDate(p.paidAt)}</td>
                    <td className="py-1.5">{PLAN_NAME[p.plan as PlanCode] ?? p.plan}</td>
                    <td className="py-1.5 text-end tabular-nums">{formatMoneyShort(p.amount)}</td>
                    <td className="py-1.5 ps-3 text-xs">{p.invoiceUrl ? <a className="text-brand-600 hover:underline" href={p.invoiceUrl} target="_blank" rel="noreferrer">{p.razorpayPaymentId}</a> : p.razorpayPaymentId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="History" subtitle="Sign-up, plan, payment and console actions">
          <ul className="space-y-2 text-sm">
            {c.history.map((h) => (
              <li key={h.id} className="flex gap-3">
                <span className="w-28 shrink-0 text-xs text-muted">{formatDateTime(h.createdAt)}</span>
                <span>{h.summary ?? h.action}</span>
              </li>
            ))}
            {c.history.length === 0 && <li className="text-muted"><UserPlus className="me-1 inline h-4 w-4" />Nothing yet.</li>}
          </ul>
        </Card>
      </div>
      {planOpen && <SetPlanDialog c={c} open={planOpen} onOpenChange={setPlanOpen} />}
      <ConfirmDialog
        open={suspendOpen}
        onOpenChange={setSuspendOpen}
        title={`Suspend ${c.name}?`}
        message="Everyone in this company is signed out and cannot sign in until you reactivate it. Their data is kept."
        confirmLabel="Suspend"
        tone="danger"
        requireReason
        reasonLabel="Reason (shown in the company's audit trail)"
        onConfirm={(reason) => suspend.mutate(reason)}
        loading={suspend.isPending}
      />
    </Page>
  );
}
