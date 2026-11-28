import { useState, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity,
  AlignLeft,
  AlertTriangle,
  ArrowRight,
  Banknote,
  Building,
  CalendarDays,
  Camera,
  ChartLine,
  ChartPie,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  FileWarning,
  HardHat,
  House,
  Info,
  ListChecks,
  PackageCheck,
  Receipt,
  Stamp,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { humanize } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { dateLocale, formatDate, formatMoney, formatMoneyCompact, relativeTime } from '../../lib/format';
import { Badge, EmptyState, ErrorState, Input, LoadingBlock, ProgressBar, StatusBadge, cx } from '../../components/ui';
import { GuardedLink as Link, Page } from '../../components/layout/AppShell';
import { ChartTooltip, SERIES, axisProps, moneyTick } from '../../components/data/charts';
import { Bullet, BulletKey, GlassCard, GlassChartCard, Meter, Pill, Stat, alertTone } from './aurora';

interface Dashboard {
  project: { name: string; code: string; currency: string; startDate: string | null; plannedCompletionDate: string | null };
  basis: Record<string, string>;
  kpis: Record<string, string | number | null | string[]> & { evmNotes: string[]; alert: string };
  charts: {
    budgetVsActualVsForecast: Array<{ category: string; budget: string; actual: string; committed: string; forecast: string }>;
    costTrend: Array<{ month: string; budget: string; actual: string; cumulativeActual: string; committed: string; labour: string; material: string }>;
    costBreakdown: Array<{ category: string; amount: string }>;
    wbsProgress: Array<{ name: string; percent: number }>;
    plannedVsActual?: Array<{ month: string; planned: number | null; actual: number | null }>;
    cashFlow: Array<{ month: string; plannedInflow: string; plannedOutflow: string; actualInflow: string; actualOutflow: string }>;
    costCodeVariance: Array<{ code: string; name: string; approvedBudget: string; eac: string; variance: string; alert: string }>;
  };
  procurement: Record<string, number>;
}

interface Ops {
  evidence: Array<{ id: string; number: string; caption: string | null; status: string; location: string | null; fileId: string; createdAt: string }>;
  manpowerToday: Array<{ id: string; totalWorkers: number; status: string; contractor: { name: string } | null }>;
  recentGrn: Array<{ id: string; number: string; receivedDate: string; status: string; acceptedValue: string; supplier: { name: string } }>;
  verificationQueue: Array<{ id: string; number: string; status: string; location: string | null; submittedQty: string; unit: string; boqItem: { itemCode: string } }>;
  billsAwaiting: Array<{ id: string; number: string; netPayable: string; contractor: { name: string } }>;
  overdueTasks: Array<{ id: string; number: string; title: string; dueDate: string | null; status: string; priority: string; owner: { name: string } | null }>;
  risks: Array<{ id: string; number: string; title: string; score: number; costExposure: string }>;
  milestones: Array<{ id: string; code: string; name: string; plannedFinish: string | null; percentComplete: string }>;
  workload: Array<{ userId: string; name: string; designation: string | null; open: number; overdue: number; completed: number }>;
}

interface InboxItem {
  id: string;
  title: string;
  docType: string;
  amount: string | null;
  submittedAt: string;
  overdue: boolean;
  link: string | null;
  currentStepName: string;
}

const n = (v: unknown) => Number(v ?? 0);
const short = (m: string) => new Intl.DateTimeFormat(dateLocale(), { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(m + '-01T00:00:00Z'));
const CHART_GRID = 'rgba(15, 42, 95, 0.08)';
const DAY = 86_400_000;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const linkCls = 'inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline';

export function DashboardPage() {
  const projectId = useProjectId();
  const { me, project, can } = useAuth();
  const navigate = useNavigate();
  const [range, setRange] = useState({ from: '', to: '' });
  const dash = useQuery({ queryKey: ['p', 'dashboard', projectId, range], queryFn: () => api.get<Dashboard>(`/projects/${projectId}/dashboard`, range), enabled: !!projectId && can('project.view') });
  const ops = useQuery({ queryKey: ['p', 'dashboard-ops', projectId], queryFn: () => api.get<Ops>(`/projects/${projectId}/dashboard/operations`), enabled: !!projectId && can('project.view') });
  const inbox = useQuery({ queryKey: ['approvals', 'inbox', projectId], queryFn: () => api.get<InboxItem[]>('/approvals/inbox', { projectId }), enabled: !!projectId });

  // Estimators (no project.view) start on the tender register instead of the cost dashboard.
  if (!can('project.view')) return can('tender.view') ? <Navigate to="/tenders" replace /> : <Page><EmptyState title="Nothing to show here" description="Your role has no access to the project dashboard." /></Page>;
  if (!projectId)
    return (
      <Page>
        {can('project.manage') ? (
          <EmptyState title="No projects yet" description="Create the first project, then add its team, cost codes and budget." action={<Link to="/projects" className="inline-flex items-center gap-1 rounded-lg bg-navy-800 px-4 py-2 text-sm font-medium text-white">Go to projects <ArrowRight className="h-4 w-4" /></Link>} />
        ) : (
          <EmptyState title="No project access yet" description="Ask an administrator to add you to a project." />
        )}
      </Page>
    );
  if (dash.error) return <Page><ErrorState error={dash.error} onRetry={() => dash.refetch()} /></Page>;
  const d = dash.data;
  const k = d?.kpis;
  const cur = project?.currency ?? 'INR';
  const money = (v: unknown) => formatMoneyCompact(String(v ?? 0), cur);

  return (
    <div className="min-h-full">
      <Page>
        <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              {greeting()}, {me?.user.name.split(' ')[0]}
            </h1>
            <p className="mt-1 text-sm text-muted">
              Cost control overview for <strong className="text-ink">{project?.name}</strong> · {formatDate(new Date())} · amounts excl. tax
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Date range for trends">
            <Link to="/daily-pack" className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#0F7A6E] px-3.5 text-sm font-medium text-white shadow-sm hover:bg-[#0B6E62]">
              Daily send (WhatsApp) <ArrowRight className="h-4 w-4" />
            </Link>
            <div className="glass flex items-center gap-1.5 rounded-xl px-2 py-1">
              <CalendarDays className="h-4 w-4 text-muted" aria-hidden />
              <Input type="date" className="w-auto border-0 bg-transparent px-1 py-1" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="Trend from" />
              <span className="text-xs text-muted">to</span>
              <Input type="date" className="w-auto border-0 bg-transparent px-1 py-1" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="Trend to" />
            </div>
          </div>
        </div>

        {!d || !k ? <LoadingBlock rows={8} /> : <CostSection d={d} k={k} money={money} inbox={inbox.data} onOpen={(to) => navigate(to)} />}

        <OpsSection d={d} ops={ops.data} money={money} />

        {d && (
          <details className="glass mt-4 rounded-[20px] p-4 text-xs text-muted">
            <summary className="flex cursor-pointer items-center gap-2 font-medium text-ink">
              <Info className="h-4 w-4" /> How these figures are calculated
            </summary>
            <ul className="mt-2 list-disc space-y-1 ps-5">
              {Object.values(d.basis).map((b) => (
                <li key={b}>{b}</li>
              ))}
              <li>Values in {cur}; compact notation (Cr = crore, L = lakh). Full figures are shown in reports and tables: approved budget {formatMoney(k?.approvedBudget as string, cur)}.</li>
            </ul>
          </details>
        )}
        {k && Number(k.pendingCost) > 0 && (
          <p className="mt-2 flex items-center gap-1 text-xs text-muted">
            <ClipboardCheck className="h-3.5 w-3.5" /> {money(k.pendingCost)} of submitted costs await approval and are not in actuals.
          </p>
        )}
      </Page>
    </div>
  );
}

// ───────────────────────── Cost overview ─────────────────────────

function CostSection({ d, k, money, inbox, onOpen }: { d: Dashboard; k: Dashboard['kpis']; money: (v: unknown) => string; inbox?: InboxItem[]; onOpen: (to: string) => void }) {
  const budget = n(k.approvedBudget);
  const incurred = n(k.incurredCost);
  const committed = n(k.committedCost);
  const eac = n(k.forecastFinalCost);
  const cvNeg = n(k.costVariance) < 0;
  const scale = Math.max(budget, eac, incurred + committed) * 1.06 || 1;
  const physical = k.physicalProgress ? Number(k.physicalProgress) * 100 : null;
  const financial = k.financialProgress ? Number(k.financialProgress) * 100 : null;
  const planned = [...(d.charts.plannedVsActual ?? [])].reverse().find((p) => p.planned !== null)?.planned ?? null;
  const cpi = k.cpi ? Number(k.cpi) : null;
  const spi = k.spi ? Number(k.spi) : null;
  const evmHint = (k.evmNotes as string[]).join(' ');
  const eacTone = k.alert === 'CRITICAL' ? 'danger' : k.alert === 'WARNING' ? 'warning' : 'success';
  const variancePct = k.costVariancePct ? `${Math.abs(Number(k.costVariancePct) * 100).toFixed(1)}%` : '—';

  const cats = d.charts.budgetVsActualVsForecast
    .map((c) => ({ name: humanize(c.category), budget: n(c.budget), actual: n(c.actual), committed: n(c.committed), forecast: n(c.forecast) }))
    .sort((a, b) => b.forecast - b.budget - (a.forecast - a.budget));
  const catMax = Math.max(1, ...cats.map((c) => Math.max(c.budget, c.forecast, c.actual + c.committed))) * 1.04;

  const trend = d.charts.costTrend.map((r) => ({ month: short(r.month), Planned: n(r.budget), Incurred: n(r.cumulativeActual), Committed: n(r.committed) }));
  const cash = d.charts.cashFlow.map((c) => ({ month: short(c.month), 'Actual inflow': n(c.actualInflow), 'Actual outflow': n(c.actualOutflow), 'Planned inflow': n(c.plannedInflow), 'Planned outflow': n(c.plannedOutflow) }));
  const netCash = cash.reduce((a, c) => a + c['Actual inflow'] - c['Actual outflow'], 0);

  return (
    <div className="space-y-4">
      {/* Row 1 — hero, forecast, progress */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <GlassCard
          tone="hero"
          className="md:col-span-2"
          title="Budget health"
          subtitle={`Spent & committed against approved budget ${money(budget)}`}
          icon={<Wallet />}
          badge={cpi !== null ? <Pill tone="onColour">CPI {k.cpi as string}{cpi < 1 ? ' · Watch' : ''}</Pill> : undefined}
        >
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <p className="text-3xl font-bold tracking-tight tabular-nums sm:text-[34px]">
              {money(incurred + committed)}
              <span className="ms-1.5 text-sm font-semibold text-white/70">of {money(budget)}</span>
            </p>
            <BulletKey onColour />
          </div>
          <div className="mt-3">
            <Bullet onColour incurred={incurred} committed={committed} budget={budget} forecast={eac} max={scale} label={`Incurred ${money(incurred)}, committed ${money(committed)}, approved budget ${money(budget)}, forecast ${money(eac)}`} incurredClass="bg-gradient-to-r from-[#9cc8ff] to-white" committedClass="bg-gradient-to-r from-[#ffb18a] to-[#ff8a5c]" />
            <div className="mt-1.5 flex justify-between text-[10.5px] tabular-nums text-white/60" aria-hidden>
              {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                <span key={f}>{money(scale * f)}</span>
              ))}
            </div>
          </div>
          <div className="mt-auto grid grid-cols-2 gap-2 pt-3 sm:grid-cols-4">
            <Stat onColour label="Incurred" value={money(incurred)} />
            <Stat onColour label="Committed" value={money(committed)} />
            <Stat onColour label="Remaining" value={money(k.remainingBudget)} />
            <Stat onColour label="Approved budget" value={money(budget)} />
          </div>
        </GlassCard>

        <GlassCard tone={eacTone} title="Forecast (EAC)" subtitle="Final cost estimate" icon={cvNeg ? <TrendingUp /> : <TrendingDown />} iconClass={cvNeg ? 'text-red-700' : 'text-emerald-700'}>
          <p className="text-3xl font-bold tracking-tight tabular-nums sm:text-[34px]" title="EAC = cost incurred + open commitments + forecast uncommitted cost to complete.">
            {money(eac)}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Pill tone={alertTone(k.alert)}>
              {cvNeg ? '▲' : '▼'} {money(Math.abs(n(k.costVariance)))} {cvNeg ? 'over' : 'under'}
            </Pill>
            <Pill tone="neutral">{variancePct}</Pill>
          </div>
          <div className="mt-auto pt-3">
            <div className="flex justify-between text-[11px] text-muted">
              <span>Cost incurred · cumulative</span>
              <span className="tabular-nums">{money(incurred)}</span>
            </div>
            <div className="mt-1 h-12" aria-hidden>
              <ResponsiveContainer>
                <AreaChart data={trend} margin={{ top: 4, right: 4, bottom: 0, left: 4 }} accessibilityLayer={false}>
                  <defs>
                    <linearGradient id="eacSpark" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={cvNeg ? '#d64545' : '#12a06a'} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={cvNeg ? '#d64545' : '#12a06a'} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <Area type="monotone" dataKey="Incurred" stroke={cvNeg ? '#d64545' : '#12a06a'} strokeWidth={2} fill="url(#eacSpark)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </GlassCard>

        <GlassCard tone="success" title="Progress" subtitle="vs planned today" icon={<House />} iconClass="text-emerald-700" badge={spi !== null ? <Pill tone={spi < 1 ? 'warn' : 'good'}>SPI {k.spi as string}</Pill> : undefined}>
          <p className="text-3xl font-bold tracking-tight tabular-nums sm:text-[34px]" title={evmHint || 'Weighted activity progress'}>
            {physical === null ? '—' : physical.toFixed(1)}
            <span className="ms-1 text-sm font-semibold text-muted">% physical</span>
          </p>
          <div className="mt-auto space-y-2.5 pt-3">
            <Meter label="Physical" value={physical} planned={planned} barClass="bg-gradient-to-r from-[#1baf7a] to-[#2fc4a8]" />
            <Meter label="Financial" value={financial} planned={planned} barClass="bg-gradient-to-r from-[#2a78d6] to-[#6250d6]" />
            {planned !== null && <p className="text-[10.5px] text-muted">▮ Planned {planned.toFixed(1)}%</p>}
          </div>
        </GlassCard>
      </div>

      {/* Secondary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Chip icon={<Building />} label="Contract value" value={money(k.revisedContractValue)} sub={`Original ${money(k.contractValue)}`} />
        <Chip icon={<Banknote />} label="Receivables" value={money(k.outstandingReceivables)} sub="Certified, not received" />
        <Chip icon={<CircleDollarSign />} label="Payables" value={money(k.outstandingPayables)} sub="Approved, not paid" />
        <Chip icon={<FileWarning />} label="Pending VO exposure" value={money(k.pendingVariationExposure)} sub="Not in budget" to="/variations" />
        <Chip icon={<Stamp />} label="Pending approvals" value={String(k.pendingApprovals ?? 0)} sub="Project-wide" to="/approvals" />
        <Chip icon={<PackageCheck />} label="Pending procurement" value={String(k.pendingProcurement ?? 0)} sub="MR · PR · PO · GRN" to="/procurement/mr" />
        <Chip icon={<AlertTriangle />} label="Overdue tasks" value={String(k.overdueTasks ?? 0)} sub="Open past due" to="/tasks" danger={n(k.overdueTasks) > 0} />
      </div>

      {/* Row 2 — categories + approvals */}
      <div className="grid gap-4 xl:grid-cols-4">
        <GlassChartCard
          className="xl:col-span-3"
          title="Cost categories"
          subtitle="Incurred + committed vs budget, with forecast · sorted by overrun"
          icon={<AlignLeft />}
          iconClass="text-[#4b3cc0]"
          legend={<BulletKey />}
          table={{ columns: ['Category', 'Budget', 'Incurred', 'Committed', 'Forecast', 'Variance'], rows: cats.map((c) => [c.name, money(c.budget), money(c.actual), money(c.committed), money(c.forecast), money(c.budget - c.forecast)]) }}
          chart={
            cats.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">No budget lines yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-[12.5px]">
                  <thead>
                    <tr className="text-[11px] text-muted">
                      <th className="w-32 pb-1 text-start font-medium">Category</th>
                      <th className="pb-1" aria-label="Chart" />
                      <th className="w-24 pb-1 text-end font-medium">Budget</th>
                      <th className="w-24 pb-1 text-end font-medium">Forecast</th>
                      <th className="w-24 pb-1 text-end font-medium">Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cats.map((c) => {
                      const over = c.forecast > c.budget;
                      return (
                        <tr key={c.name} className="border-t border-dashed border-slate-200/80">
                          <td className="truncate py-1.5 pe-3">{c.name}</td>
                          <td className="py-1.5">
                            <Bullet size="sm" incurred={c.actual} committed={c.committed} budget={c.budget} forecast={c.forecast} max={catMax} label={`${c.name}: incurred ${money(c.actual)}, committed ${money(c.committed)}, budget ${money(c.budget)}, forecast ${money(c.forecast)}`} />
                          </td>
                          <td className="py-1.5 text-end tabular-nums text-muted">{money(c.budget)}</td>
                          <td className="py-1.5 text-end font-semibold tabular-nums">{money(c.forecast)}</td>
                          <td className={cx('py-1.5 text-end font-semibold tabular-nums', over ? 'text-red-700' : 'text-emerald-700')}>
                            {over ? '−' : '+'}
                            {money(Math.abs(c.budget - c.forecast))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          }
        />
        <ApprovalsTile inbox={inbox} money={money} onOpen={onOpen} />
      </div>

      {/* Row 3 — trends */}
      <div className="grid gap-4 xl:grid-cols-2">
        <GlassChartCard
          title="Cost trend (cumulative)"
          subtitle="Cost incurred vs time-phased approved budget"
          icon={<ChartLine />}
          iconClass="text-navy-700"
          legend={<LegendRow items={[{ label: 'Planned budget (linear)', color: SERIES[0], line: true }, { label: 'Cost incurred', color: SERIES[1] }, { label: 'New commitments / month', color: SERIES[2] }]} />}
          table={{ columns: ['Month', 'Planned', 'Incurred (cum.)', 'Committed'], rows: d.charts.costTrend.map((r) => [short(r.month), money(r.budget), money(r.cumulativeActual), money(r.committed)]) }}
          chart={
            <div className="h-60">
              <ResponsiveContainer>
                <ComposedChart data={trend} margin={{ left: 4, right: 8, top: 4 }}>
                  <defs>
                    <linearGradient id="trendInc" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={SERIES[1]} stopOpacity={0.25} />
                      <stop offset="100%" stopColor={SERIES[1]} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={CHART_GRID} vertical={false} />
                  <XAxis dataKey="month" {...axisProps} axisLine={false} />
                  <YAxis tickFormatter={moneyTick} {...axisProps} axisLine={false} width={76} />
                  <Tooltip content={<ChartTooltip />} />
                  <Bar dataKey="Committed" name="New commitments / month" fill={SERIES[2]} radius={[4, 4, 0, 0]} maxBarSize={16} />
                  <Line type="monotone" dataKey="Planned" name="Planned budget (linear)" stroke={SERIES[0]} strokeWidth={2} strokeDasharray="6 4" dot={false} />
                  <Area type="monotone" dataKey="Incurred" name="Cost incurred" stroke={SERIES[1]} strokeWidth={2.5} fill="url(#trendInc)" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          }
        />
        <GlassChartCard
          title="Cash flow"
          subtitle="Approved receipts and payments vs plan"
          icon={<CircleDollarSign />}
          iconClass="text-[#4b3cc0]"
          badge={
            <span className="text-end leading-tight">
              <span className="block text-[10.5px] text-muted">Net (period)</span>
              <span className={cx('text-base font-bold tabular-nums', netCash < 0 && 'text-red-700')}>{money(netCash)}</span>
            </span>
          }
          legend={<LegendRow items={[{ label: 'Actual inflow', color: SERIES[2] }, { label: 'Actual outflow', color: SERIES[1] }, { label: 'Planned inflow', color: SERIES[2], line: true }, { label: 'Planned outflow', color: SERIES[1], line: true }]} />}
          table={{ columns: ['Month', 'Plan in', 'Actual in', 'Plan out', 'Actual out'], rows: d.charts.cashFlow.map((c) => [short(c.month), money(c.plannedInflow), money(c.actualInflow), money(c.plannedOutflow), money(c.actualOutflow)]) }}
          chart={
            <div className="h-60">
              <ResponsiveContainer>
                <ComposedChart data={cash} barGap={2} margin={{ left: 4, right: 8, top: 4 }}>
                  <defs>
                    <linearGradient id="cashIn" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#34d399" />
                      <stop offset="100%" stopColor="#0e9f6e" />
                    </linearGradient>
                    <linearGradient id="cashOut" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#fb923c" />
                      <stop offset="100%" stopColor="#e2552a" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={CHART_GRID} vertical={false} />
                  <XAxis dataKey="month" {...axisProps} axisLine={false} />
                  <YAxis tickFormatter={moneyTick} {...axisProps} axisLine={false} width={76} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(15,42,95,0.05)' }} />
                  <Bar dataKey="Actual inflow" fill="url(#cashIn)" radius={[4, 4, 0, 0]} maxBarSize={16} />
                  <Bar dataKey="Actual outflow" fill="url(#cashOut)" radius={[4, 4, 0, 0]} maxBarSize={16} />
                  <Line type="monotone" dataKey="Planned inflow" stroke={SERIES[2]} strokeWidth={1.5} strokeDasharray="4 4" dot={false} />
                  <Line type="monotone" dataKey="Planned outflow" stroke={SERIES[1]} strokeWidth={1.5} strokeDasharray="4 4" dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          }
        />
      </div>
    </div>
  );
}

function Chip({ icon, label, value, sub, to, danger }: { icon: ReactNode; label: string; value: string; sub: string; to?: string; danger?: boolean }) {
  const body = (
    <>
      <span className={cx('flex items-center gap-1.5 text-[11px] text-muted [&>svg]:h-3.5 [&>svg]:w-3.5', danger && 'text-red-700')}>
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className={cx('mt-1 block truncate text-lg font-bold tabular-nums', danger && 'text-red-700')}>{value}</span>
      <span className="block truncate text-[11px] text-muted">{sub}</span>
    </>
  );
  const cls = 'glass block min-w-0 rounded-2xl px-3.5 py-3';
  return to ? (
    <Link to={to} className={cx(cls, 'transition hover:bg-white/85')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function LegendRow({ items }: { items: Array<{ label: string; color: string; line?: boolean }> }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted" aria-label="Legend">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.line ? <span className="h-0 w-3.5 border-t-2 border-dashed" style={{ borderColor: i.color }} aria-hidden /> : <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

function ApprovalsTile({ inbox, money, onOpen }: { inbox?: InboxItem[]; money: (v: unknown) => string; onOpen: (to: string) => void }) {
  const groups = Object.values(
    (inbox ?? []).reduce<Record<string, { type: string; count: number; amount: number; overdue: number }>>((acc, a) => {
      const g = acc[a.docType] ?? { type: a.docType, count: 0, amount: 0, overdue: 0 };
      g.count += 1;
      g.amount += n(a.amount);
      if (a.overdue) g.overdue += 1;
      acc[a.docType] = g;
      return acc;
    }, {}),
  ).sort((a, b) => b.count - a.count);
  return (
    <GlassCard title="Approvals" subtitle="Waiting on you" icon={<ListChecks />} iconClass="text-amber-700" badge={inbox ? <Pill tone={inbox.length ? 'warn' : 'good'}>{inbox.length}</Pill> : undefined}>
      {!inbox ? (
        <LoadingBlock rows={3} />
      ) : inbox.length === 0 ? (
        <p className="py-4 text-sm text-muted">Nothing awaiting your approval.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {groups.slice(0, 4).map((g) => (
              <Link key={g.type} to="/approvals" className="min-w-0 rounded-xl border border-white bg-white/70 px-3 py-2 transition hover:bg-white">
                <span className="flex justify-between text-[11px] text-muted">
                  <span className="truncate">{humanize(g.type)}</span>
                  <span aria-hidden>›</span>
                </span>
                <span className={cx('block text-xl font-bold tabular-nums', g.overdue && 'text-red-700')}>{g.count}</span>
                <span className="block truncate text-[11px] text-muted">{g.amount ? money(g.amount) : g.overdue ? `${g.overdue} overdue` : '—'}</span>
              </Link>
            ))}
          </div>
          <ul className="mt-2 divide-y divide-slate-200/70">
            {inbox.slice(0, 3).map((a) => (
              <li key={a.id}>
                <button onClick={() => a.link && onOpen(a.link)} className="flex w-full items-center justify-between gap-3 py-1.5 text-start hover:opacity-80">
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium">{a.title}</span>
                    <span className="text-[11px] text-muted">
                      {a.currentStepName} · {relativeTime(a.submittedAt)}
                    </span>
                  </span>
                  <span className="shrink-0 text-end text-xs">
                    {a.amount && <span className="block font-semibold tabular-nums">{money(a.amount)}</span>}
                    {a.overdue && <Badge tone="danger">Overdue</Badge>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link to="/approvals" className={cx(linkCls, 'mt-auto pt-2')}>
        Open approval inbox <ArrowRight className="h-3 w-3" />
      </Link>
    </GlassCard>
  );
}

// ───────────────────────── Operations ─────────────────────────

function OpsSection({ d, ops, money }: { d?: Dashboard; ops?: Ops; money: (v: unknown) => string }) {
  const k = d?.kpis;
  const breakdown = (d?.charts.costBreakdown ?? []).map((c) => ({ name: humanize(c.category), amount: n(c.amount) })).filter((c) => c.amount > 0);
  const breakdownTotal = breakdown.reduce((a, c) => a + c.amount, 0);
  const alertCodes = (d?.charts.costCodeVariance ?? []).slice(0, 3);
  const alertRisks = (ops?.risks ?? []).slice(0, Math.max(1, 4 - alertCodes.length));
  const moreAlerts = (d?.charts.costCodeVariance.length ?? 0) + (ops?.risks.length ?? 0) - alertCodes.length - alertRisks.length;
  const share = (v: number) => (breakdownTotal ? `${((v / breakdownTotal) * 100).toFixed(1)}%` : '—');
  return (
    <>
      <div className="mt-4 grid gap-4 xl:grid-cols-4">
        <MilestoneTimeline className="xl:col-span-2" ops={ops} money={money} />
        <GlassCard title="Cost alerts" subtitle="Warning or critical codes" icon={<AlertTriangle />} iconClass="text-red-700" actions={<Link to="/budget" className={linkCls}>Budget</Link>}>
          {d?.charts.costCodeVariance.length === 0 && ops?.risks.length === 0 && <p className="text-sm text-muted">No cost codes at warning or critical level.</p>}
          <ul className="divide-y divide-slate-200/70">
            {alertCodes.map((c) => (
              <li key={c.code} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {c.code} {c.name}
                  </span>
                  <span className="text-xs text-muted">
                    EAC {money(c.eac)} vs {money(c.approvedBudget)}
                  </span>
                </span>
                <StatusBadge status={c.alert} />
              </li>
            ))}
            {alertRisks.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link to={`/risks/${r.id}`} className="min-w-0 hover:underline">
                  <span className="block truncate font-medium">{r.title}</span>
                  <span className="text-xs text-muted">
                    Risk score {r.score} · exposure {money(r.costExposure)}
                  </span>
                </Link>
                <Badge tone="danger">Risk</Badge>
              </li>
            ))}
          </ul>
          {moreAlerts > 0 && (
            <Link to="/budget" className={cx(linkCls, 'mt-auto pt-2')}>
              +{moreAlerts} more <ArrowRight className="h-3 w-3" />
            </Link>
          )}
        </GlassCard>
        <GlassCard title="Where money went" subtitle={k ? `Cost incurred ${money(k.incurredCost)}` : 'Cost incurred by category'} icon={<ChartPie />} iconClass="text-amber-700">
          {breakdown.length === 0 ? (
            <p className="text-sm text-muted">No cost incurred yet.</p>
          ) : (
            <>
              <div className="flex h-3 gap-0.5 overflow-hidden rounded-md" role="img" aria-label={breakdown.map((c) => `${c.name} ${share(c.amount)}`).join(', ')}>
                {breakdown.map((c, i) => (
                  <div key={c.name} style={{ width: share(c.amount), background: SERIES[i % SERIES.length] }} />
                ))}
              </div>
              <ul className="mt-3 space-y-1.5">
                {breakdown.map((c, i) => (
                  <li key={c.name} className="flex items-center gap-2 text-xs">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: SERIES[i % SERIES.length] }} aria-hidden />
                    <span className="truncate text-muted">{c.name}</span>
                    <span className="ms-auto font-semibold tabular-nums">{money(c.amount)}</span>
                    <span className="w-11 text-end tabular-nums text-muted">{share(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </GlassCard>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <GlassCard title="Today’s activities" subtitle={formatDate(new Date())} icon={<Activity />} iconClass="text-navy-700">
          {ops ? (
            <div className="grid grid-cols-2 gap-2 text-center">
              {[
                { icon: <HardHat className="mx-auto h-5 w-5 text-navy-700" />, v: ops.manpowerToday.reduce((a, m) => a + m.totalWorkers, 0), l: 'Manpower on site', to: '/manpower' },
                { icon: <PackageCheck className="mx-auto h-5 w-5 text-navy-700" />, v: ops.recentGrn.filter((g) => g.receivedDate.slice(0, 10) === new Date().toISOString().slice(0, 10)).length, l: 'Material receipts', to: '/procurement/grn' },
                { icon: <ClipboardList className="mx-auto h-5 w-5 text-navy-700" />, v: ops.verificationQueue.length, l: 'Measurements in queue', to: '/measurement-verification' },
                { icon: <Receipt className="mx-auto h-5 w-5 text-navy-700" />, v: ops.billsAwaiting.length, l: 'Bills to certify', to: '/subcontractor-bills' },
              ].map((x) => (
                <Link key={x.l} to={x.to} className="rounded-xl border border-white bg-white/70 p-2.5 transition hover:bg-white">
                  {x.icon}
                  <p className="mt-1 text-xl font-bold tabular-nums">{x.v}</p>
                  <p className="text-[11px] text-muted">{x.l}</p>
                </Link>
              ))}
            </div>
          ) : (
            <LoadingBlock rows={2} />
          )}
        </GlassCard>
        <GlassCard title="Overdue tasks" subtitle="Overdue or blocked" icon={<AlertTriangle />} iconClass="text-red-700" actions={<Link to="/tasks" className={linkCls}>Task board</Link>}>
          {ops?.overdueTasks.length === 0 && <p className="text-sm text-muted">No overdue tasks.</p>}
          <ul className="divide-y divide-slate-200/70">
            {ops?.overdueTasks.slice(0, 5).map((t) => (
              <li key={t.id}>
                <Link to={`/tasks/${t.id}`} className="flex items-center justify-between gap-3 py-2 hover:opacity-80">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{t.title}</span>
                    <span className="text-xs text-muted">
                      {t.owner?.name ?? 'Unassigned'} · due {formatDate(t.dueDate)}
                    </span>
                  </span>
                  <StatusBadge status={t.status === 'BLOCKED' ? 'BLOCKED' : 'OVERDUE'} label={t.status === 'BLOCKED' ? 'Blocked' : 'Overdue'} />
                </Link>
              </li>
            ))}
          </ul>
        </GlassCard>
        <GlassCard title="Measurements" subtitle="Awaiting verification" icon={<ClipboardCheck />} iconClass="text-navy-700" actions={<Link to="/measurement-verification" className={linkCls}>Queue</Link>}>
          {ops?.verificationQueue.length === 0 && <p className="text-sm text-muted">Queue is empty.</p>}
          <ul className="divide-y divide-slate-200/70">
            {ops?.verificationQueue.slice(0, 5).map((m) => (
              <li key={m.id}>
                <Link to={`/measurements/${m.id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:opacity-80">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {m.number} · {m.boqItem.itemCode}
                    </span>
                    <span className="text-xs text-muted">{m.location}</span>
                  </span>
                  <StatusBadge status={m.status} />
                </Link>
              </li>
            ))}
          </ul>
        </GlassCard>
        <GlassCard title="Progress by WBS" subtitle="Weighted by activity" icon={<House />} iconClass="text-emerald-700" actions={<Link to="/schedule" className={linkCls}>Schedule</Link>}>
          {d && d.charts.wbsProgress.length === 0 && <p className="text-sm text-muted">No scheduled activities yet.</p>}
          <ul className="space-y-2.5">
            {d?.charts.wbsProgress.slice(0, 6).map((w) => (
              <li key={w.name}>
                <div className="mb-0.5 flex justify-between text-xs">
                  <span className="truncate text-muted">{w.name}</span>
                  <span className="font-semibold tabular-nums">{w.percent}%</span>
                </div>
                <ProgressBar value={w.percent} tone={w.percent >= 100 ? 'success' : 'primary'} label={w.name} />
              </li>
            ))}
          </ul>
        </GlassCard>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-4">
        <GlassCard className="xl:col-span-3" title="Recent site photos" icon={<Camera />} iconClass="text-navy-700" actions={<Link to="/evidence" className={linkCls}>View all <ArrowRight className="h-3 w-3" /></Link>}>
          {ops?.evidence.length === 0 && <EmptyState title="No site photos yet" icon={<Camera className="h-6 w-6" />} />}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {ops?.evidence.slice(0, 6).map((e) => (
              <li key={e.id}>
                <Link to={`/evidence?focus=${e.id}`} className="group block overflow-hidden rounded-xl border border-white bg-white/70">
                  <img src={api.url(`/files/${e.fileId}`)} alt={e.caption ?? e.number} loading="lazy" className="aspect-[4/3] w-full object-cover transition group-hover:opacity-90" />
                  <div className="p-2">
                    <p className="truncate text-xs font-medium">{e.caption ?? e.number}</p>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-[11px] text-muted">{relativeTime(e.createdAt)}</span>
                      <StatusBadge status={e.status} />
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </GlassCard>
        <GlassCard title="Team workload" icon={<Users />} iconClass="text-navy-700" actions={<Link to="/team" className={linkCls}>Team</Link>}>
          <ul className="space-y-3">
            {ops?.workload.slice(0, 6).map((w) => {
              const total = w.open + w.completed;
              return (
                <li key={w.userId}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="truncate font-medium">{w.name}</span>
                    <span className="text-xs tabular-nums text-muted">
                      {w.open} open{w.overdue ? <span className="text-red-600"> · {w.overdue} overdue</span> : null}
                    </span>
                  </div>
                  <ProgressBar value={total ? (w.completed / total) * 100 : 0} tone={w.overdue ? 'danger' : 'success'} label={`${w.name} completion`} />
                </li>
              );
            })}
          </ul>
        </GlassCard>
      </div>
    </>
  );
}

/** Upcoming milestones laid out on a date track, with bills awaiting certification below. */
function MilestoneTimeline({ ops, money, className }: { ops?: Ops; money: (v: unknown) => string; className?: string }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const items = (ops?.milestones ?? []).filter((m) => m.plannedFinish).map((m) => ({ ...m, at: new Date(m.plannedFinish!.slice(0, 10) + 'T00:00:00').getTime(), pct: Number(m.percentComplete) }));
  const start = Math.min(today.getTime() - 3 * DAY, ...items.map((m) => m.at));
  const end = Math.max(today.getTime() + 28 * DAY, ...items.map((m) => m.at + 2 * DAY));
  const pos = (t: number) => `${((t - start) / (end - start)) * 100}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => start + (end - start) * f);
  const atRisk = items.filter((m) => m.at < today.getTime() && m.pct < 100).length;
  return (
    <GlassCard
      className={className}
      title="Upcoming milestones"
      subtitle="Planned finish on a timeline"
      icon={<CalendarDays />}
      iconClass="text-navy-700"
      badge={atRisk ? <Pill tone="bad">{atRisk} late</Pill> : items.length ? <Pill tone="good">On track</Pill> : undefined}
      actions={<Link to="/schedule" className={linkCls}>Schedule</Link>}
    >
      {!ops ? (
        <LoadingBlock rows={3} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">No open milestones.</p>
      ) : (
        <div className="relative">
          <div className="grid grid-cols-[minmax(0,9rem)_1fr_2.25rem] gap-x-3 pb-1 text-[10.5px] text-muted sm:grid-cols-[minmax(0,12rem)_1fr_2.25rem]" aria-hidden>
            <span />
            <div className="flex justify-between">
              {ticks.map((t) => (
                <span key={t}>{formatDate(new Date(t), { day: '2-digit', month: 'short' })}</span>
              ))}
            </div>
            <span />
          </div>
          <ul>
            {items.slice(0, 6).map((m) => {
              const late = m.at < today.getTime() && m.pct < 100;
              const done = m.pct >= 100;
              return (
                <li key={m.id} className="grid grid-cols-[minmax(0,9rem)_1fr_2.25rem] items-center gap-x-3 py-1.5 text-xs sm:grid-cols-[minmax(0,12rem)_1fr_2.25rem]">
                  <span className={cx('truncate', late && 'font-medium text-red-700')} title={m.name}>
                    {m.name}
                  </span>
                  <div className="relative h-5 rounded bg-[repeating-linear-gradient(90deg,rgba(15,42,95,0.06)_0,rgba(15,42,95,0.06)_1px,transparent_1px,transparent_25%)]" role="img" aria-label={`${m.name}: planned ${formatDate(m.plannedFinish)}, ${m.pct.toFixed(0)}% complete${late ? ', late' : ''}`}>
                    <div className={cx('absolute top-1 h-3 rounded-full', late ? 'bg-red-200' : done ? 'bg-emerald-200' : 'bg-brand-100')} style={{ left: pos(Math.min(m.at, today.getTime())), width: `${(Math.abs(m.at - today.getTime()) / (end - start)) * 100}%` }} />
                    <div className={cx('absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border-2 border-white', late ? 'bg-red-500' : done ? 'bg-emerald-500' : 'bg-brand-600')} style={{ left: pos(m.at) }} />
                  </div>
                  <span className="text-end text-[10.5px] tabular-nums text-muted">{m.pct.toFixed(0)}%</span>
                </li>
              );
            })}
          </ul>
          <div className="pointer-events-none absolute bottom-0 top-5 grid w-full grid-cols-[minmax(0,9rem)_1fr_2.25rem] gap-x-3 sm:grid-cols-[minmax(0,12rem)_1fr_2.25rem]" aria-hidden>
            <span />
            <div className="relative">
              <div className="absolute bottom-0 top-0 w-0.5 bg-red-500/80" style={{ left: pos(today.getTime()) }} />
            </div>
          </div>
        </div>
      )}
      {!!ops?.billsAwaiting.length && (
        <ul className="mt-3 divide-y divide-slate-200/70 border-t border-slate-200/70">
          {ops.billsAwaiting.slice(0, 3).map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 py-1.5 text-xs">
              <Link to={`/subcontractor-bills/${b.id}`} className="min-w-0 truncate hover:underline">
                <span className="font-medium">{b.number}</span> awaiting certification · {b.contractor.name}
              </Link>
              <span className="shrink-0 font-semibold tabular-nums">{money(b.netPayable)}</span>
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  );
}
