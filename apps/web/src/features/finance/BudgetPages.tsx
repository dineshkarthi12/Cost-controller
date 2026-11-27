import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Boxes, Calculator, Lock, Pencil, Save, TriangleAlert } from 'lucide-react';
import type { CostPosition } from '@toprock/shared';
import { api, type Paged } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatMoneyShort, formatMoneyCompact, formatPct, humanize } from '../../lib/format';
import { Badge, Button, Card, ConfirmDialog, Dialog, ErrorState, Field, Input, KpiCard, LoadingBlock, PermissionDenied, Select, StatusBadge, Textarea, cx } from '../../components/ui';
import { DataTable } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { ChartCard, ChartTooltip, GRID, SERIES, axisProps, moneyTick } from '../../components/data/charts';
import { PageHeader } from '../../components/layout/AppShell';

interface Row {
  costCodeId: string;
  code: string;
  name: string;
  category: string;
  position: CostPosition;
  forecastAssumptions: string | null;
  forecastPeriod: string | null;
}
interface BudgetResp {
  rows: Row[];
  total: CostPosition;
  byCategory: Array<{ category: string; position: CostPosition }>;
  baselinedAt: string | null;
  currency: string;
  contractValue: string;
  boqValue: string;
  basis: string;
  revisions: Array<{ id: string; number: string; type: string; title: string; totalDelta: string; status: string; createdAt: string }>;
}

const money = (v: string, c?: string) => <span className="tabular-nums" title={formatMoney(v, c)}>{formatMoneyShort(v, c)}</span>;
/** Budget sheets read in lakh (₹ L) so every column has the same scale; the full amount is in the tooltip. */
const inLakh = (v: string, c?: string) => (c && c !== 'INR' ? formatMoneyShort(v, c) : (Number(v) / 1e5).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const lakh = (v: string, c?: string) => <span className="tabular-nums" title={formatMoney(v, c)}>{inLakh(v, c)}</span>;

/** What the project earns (BOQ value, else contract value) against the original budget: the expected margin. Live while editing. */
function MarginStrip({ boqValue, contractValue, budget, currency, editing }: { boqValue: string; contractValue: string; budget: string; currency: string; editing: boolean }) {
  const revenue = Number(boqValue) > 0 ? Number(boqValue) : Number(contractValue);
  if (!revenue) return null;
  const margin = revenue - Number(budget);
  const pct = (margin / revenue) * 100;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border border-line bg-white px-4 py-3 text-sm">
      <span>
        <span className="text-muted">{Number(boqValue) > 0 ? 'BOQ value' : 'Contract value'}</span> <span className="font-medium tabular-nums">{formatMoney(String(revenue), currency)}</span>
      </span>
      <span>
        <span className="text-muted">{editing ? 'Budget being edited' : 'Original budget'}</span> <span className="font-medium tabular-nums">{formatMoney(budget, currency)}</span>
      </span>
      <span className={cx('font-semibold', margin < 0 ? 'text-red-600' : 'text-emerald-700')}>
        Expected margin {formatMoney(String(margin), currency)} ({pct.toFixed(1)}%)
      </span>
      <span className="text-xs text-muted">Before tax. Margin = {Number(boqValue) > 0 ? 'BOQ value' : 'contract value'} − budget.</span>
    </div>
  );
}

interface FromBom {
  rows: Array<{ costCodeId: string; code: string; name: string; category: string; isActive: boolean; currentBudget: string; bomAmount: string; byKind: Record<string, string>; lines: number; unpricedLines: number }>;
  unassigned: { bomAmount: string; byKind: Record<string, string>; lines: number; unpricedLines: number; items: string[] };
  totals: { bomAmount: string; unpricedLines: number; bomLines: number; currentBudget: string; boqValue: string; contractValue: string };
  baselined: boolean;
}

/** Proposes the original budget from the BOM, cost code by cost code; the budget form is filled for the user to review and save. */
function FillFromBom({ projectId, currency, onApply }: { projectId: string; currency: string; onApply: (values: Record<string, string>) => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'replace' | 'add'>('replace');
  const [target, setTarget] = useState('');
  const q = useQuery({ queryKey: ['p', 'budget-from-bom', projectId], queryFn: () => api.get<FromBom>(`/projects/${projectId}/budget/from-bom`), enabled: open });
  const d = q.data;
  const unassigned = Number(d?.unassigned.bomAmount ?? 0);
  const proposal = useMemo(() => {
    if (!d) return [];
    return d.rows
      .map((r) => {
        const bom = Number(r.bomAmount) + (target === r.costCodeId ? unassigned : 0);
        const next = mode === 'replace' ? bom : Number(r.currentBudget) + bom;
        return { ...r, bom, next };
      })
      .filter((r) => r.bom > 0);
  }, [d, mode, target, unassigned]);
  const KIND: Record<string, string> = { MATERIAL: 'material', LABOUR: 'labour', EQUIPMENT: 'equipment', OTHER: 'other' };
  return (
    <>
      <Button variant="outline" icon={<Boxes className="h-4 w-4" />} onClick={() => setOpen(true)}>
        Fill from BOM
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        size="lg"
        title="Fill the original budget from the BOM"
        description="BOM amounts are added up by cost code: each BOM item follows the cost code of its BOQ item; labour and equipment lines go to the labour or equipment cost code of the same WBS element when there is one. Nothing is saved until you press “Save original budget”."
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              disabled={!proposal.length}
              onClick={() => {
                onApply(Object.fromEntries(proposal.map((r) => [r.costCodeId, r.next.toFixed(2)])));
                setOpen(false);
                toast.success(`Budget form filled for ${proposal.length} cost code${proposal.length === 1 ? '' : 's'}. Check the amounts, then press “Save original budget”.`, { duration: 8000 });
              }}
            >
              Fill budget form
            </Button>
          </>
        }
      >
        {q.isLoading || !d ? (
          <LoadingBlock rows={4} />
        ) : Number(d.totals.bomAmount) === 0 ? (
          <p className="text-sm text-muted">
            The BOM has no priced lines yet. Import the BOM and price it (BOQ → BOM: link materials and refresh rates) first.
          </p>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-2"><input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace the budget of these cost codes with the BOM amount</label>
              <label className="inline-flex items-center gap-2"><input type="radio" name="mode" checked={mode === 'add'} onChange={() => setMode('add')} /> Add the BOM amount to the current budget</label>
            </div>
            {d.totals.unpricedLines > 0 && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                {d.totals.unpricedLines} of {d.totals.bomLines} BOM lines have no rate and are not included. Price them on the BOM page for a complete budget.
              </p>
            )}
            {unassigned > 0 && (
              <div className="rounded-lg border border-line p-3">
                <p>
                  {formatMoney(d.unassigned.bomAmount, currency)} from {d.unassigned.lines} line{d.unassigned.lines === 1 ? '' : 's'} has no cost code (BOM items {d.unassigned.items.join(', ')} are not linked to a BOQ item with a cost code). Put it under:
                </p>
                <Select
                  className="mt-2 w-full sm:w-80"
                  aria-label="Cost code for BOM lines without one"
                  options={d.rows.filter((r) => r.isActive).map((r) => ({ value: r.costCodeId, label: `${r.code} — ${r.name}` }))}
                  placeholder="Leave out of the budget"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                />
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-start text-xs text-muted uppercase">
                  <tr>
                    <th className="px-2 py-1.5 font-semibold">Cost code</th>
                    <th className="px-2 py-1.5 text-end font-semibold">Current</th>
                    <th className="px-2 py-1.5 text-end font-semibold">From BOM</th>
                    <th className="px-2 py-1.5 text-end font-semibold">New budget</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {proposal.map((r) => (
                    <tr key={r.costCodeId} className="align-top">
                      <td className="px-2 py-1.5">
                        <span className="font-medium">{r.code}</span> {r.name}
                        <span className="block text-xs text-muted">
                          {Object.entries(r.byKind).map(([k, v]) => `${KIND[k] ?? k} ${formatMoney(v, currency)}`).join(' · ')}
                          {target === r.costCodeId && unassigned > 0 ? ` · + ${formatMoney(d.unassigned.bomAmount, currency)} without a cost code` : ''}
                          {r.unpricedLines ? ` · ${r.unpricedLines} unpriced` : ''}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-end tabular-nums">{formatMoney(r.currentBudget, currency)}</td>
                      <td className="px-2 py-1.5 text-end tabular-nums">{formatMoney(r.bom.toFixed(2), currency)}</td>
                      <td className="px-2 py-1.5 text-end font-semibold tabular-nums">{formatMoney(r.next.toFixed(2), currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted">
              Cost codes not in the BOM (subcontract, overheads, preliminaries…) keep their budget; enter those by hand. BOM total {formatMoney(d.totals.bomAmount, currency)}; BOQ value {formatMoney(d.totals.boqValue, currency)}.
            </p>
          </div>
        )}
      </Dialog>
    </>
  );
}

export function BudgetPage() {
  const projectId = useProjectId();
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p', 'budget', projectId], queryFn: () => api.get<BudgetResp>(`/projects/${projectId}/budget`) });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, { originalAmount: string; contingencyAmount: string }>>({});
  const [confirmBaseline, setConfirmBaseline] = useState(false);
  const [fromBoq, setFromBoq] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(Object.fromEntries(q.data.rows.map((r) => [r.costCodeId, { originalAmount: r.position.originalBudget, contingencyAmount: r.position.contingency }])));
  }, [q.data]);
  const save = useMutation({ mutationFn: () => api.put(`/projects/${projectId}/budget/lines`, { lines: Object.entries(draft).map(([costCodeId, v]) => ({ costCodeId, ...v })) }), onSuccess: () => { toast.success('Original budget saved'); setEditing(false); void qc.invalidateQueries({ queryKey: ['p'] }); }, onError: (e: Error) => toast.error(e.message) });
  const baseline = useMutation({ mutationFn: () => api.post(`/projects/${projectId}/budget/baseline`), onSuccess: () => { toast.success('Budget baselined'); setConfirmBaseline(false); void qc.invalidateQueries({ queryKey: ['p'] }); }, onError: (e: Error) => toast.error(e.message) });
  if (!can('budget.view')) return <PermissionDenied />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingBlock rows={8} />;
  const t = q.data.total;
  const cur = q.data.currency;
  const draftTotal = Object.values(draft).reduce((a, v) => a + Number(v.originalAmount || 0), 0);
  return (
    <>
      <PageHeader
        title="Budget control"
        subtitle={q.data.basis}
        actions={
          <>
            {!q.data.baselinedAt && can('budget.manage') && !editing && <Button variant="outline" icon={<Calculator className="h-4 w-4" />} onClick={() => setFromBoq(true)}>Budget from BOQ</Button>}
            {!q.data.baselinedAt && can('budget.manage') && (
              <FillFromBom
                projectId={projectId}
                currency={cur}
                onApply={(values) => {
                  setDraft((d) => {
                    const next = { ...d };
                    for (const [id, amount] of Object.entries(values)) next[id] = { contingencyAmount: next[id]?.contingencyAmount ?? '0', originalAmount: amount };
                    return next;
                  });
                  setEditing(true);
                }}
              />
            )}
            {!q.data.baselinedAt && can('budget.manage') && (editing ? <Button icon={<Save className="h-4 w-4" />} loading={save.isPending} onClick={() => save.mutate()}>Save original budget</Button> : <Button variant="outline" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)}>Edit original budget</Button>)}
            {!q.data.baselinedAt && can('budget.approve') && !editing && <Button icon={<Lock className="h-4 w-4" />} onClick={() => setConfirmBaseline(true)}>Baseline budget</Button>}
            {q.data.baselinedAt && <Badge tone="success">Baselined {formatDate(q.data.baselinedAt)}</Badge>}
            <Link to="/budget/revisions/new"><Button variant="outline">New revision / transfer</Button></Link>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Original budget" value={formatMoneyCompact(t.originalBudget, cur)} />
        <KpiCard label="Approved budget (BAC)" value={formatMoneyCompact(t.approvedBudget, cur)} sub={`Contingency ${formatMoneyCompact(t.contingency, cur)}`} />
        <KpiCard label="Cost incurred" value={formatMoneyCompact(t.incurred, cur)} sub={`Actual ${formatMoneyCompact(t.actual, cur)} · accrued ${formatMoneyCompact(t.accrued, cur)}`} tone="success" />
        <KpiCard label="Open commitments" value={formatMoneyCompact(t.openCommitments, cur)} tone="neutral" />
        <KpiCard label="Remaining budget" value={formatMoneyCompact(t.remainingBudget, cur)} tone={Number(t.remainingBudget) < 0 ? 'danger' : 'primary'} />
        <KpiCard label="Pending (unapproved)" value={formatMoneyCompact(t.pending, cur)} sub={`VO exposure ${formatMoneyCompact(t.pendingVariationExposure, cur)}`} tone="warning" hint="Submitted costs awaiting approval and pending variations — excluded from actual cost and budget." />
      </div>
      <MarginStrip boqValue={q.data.boqValue} contractValue={q.data.contractValue} budget={editing ? String(draftTotal) : t.originalBudget} currency={cur} editing={editing} />
      <Card bodyClassName="p-0" title="Cost codes" subtitle={editing ? `Editing original budget — total ${formatMoney(String(draftTotal), cur)}` : `Amounts in ${cur === 'INR' ? '₹ lakh' : cur} · click a cost code to see its ledger entries.`}>
        <DataTable
          rows={q.data.rows}
          rowKey={(r) => r.costCodeId}
          dense
          caption="Budget by cost code"
          columns={[
            { key: 'code', header: 'Code', cell: (r) => <Link to={`/budget/ledger?costCodeId=${r.costCodeId}`} className="font-medium whitespace-nowrap text-navy-800 hover:underline">{r.code}</Link> },
            { key: 'name', header: 'Description', cell: (r) => <span><span className="block">{r.name}</span><span className="text-xs text-muted">{humanize(r.category)}</span></span> },
            {
              key: 'ob',
              header: 'Original',
              align: 'right',
              cell: (r) =>
                editing ? (
                  <Input className="num h-8 w-36" inputMode="decimal" aria-label={`Original budget ${r.code}`} value={draft[r.costCodeId]?.originalAmount ?? ''} onChange={(e) => setDraft({ ...draft, [r.costCodeId]: { ...draft[r.costCodeId], originalAmount: e.target.value } })} />
                ) : (
                  lakh(r.position.originalBudget, cur)
                ),
            },
            { key: 'cont', header: 'Contingency', align: 'right', hideOnMobile: true, cell: (r) => (editing ? <Input className="num h-8 w-28" inputMode="decimal" aria-label={`Contingency ${r.code}`} value={draft[r.costCodeId]?.contingencyAmount ?? ''} onChange={(e) => setDraft({ ...draft, [r.costCodeId]: { ...draft[r.costCodeId], contingencyAmount: e.target.value } })} /> : lakh(r.position.contingency, cur)) },
            { key: 'bac', header: 'Approved', align: 'right', cell: (r) => lakh(r.position.approvedBudget, cur) },
            { key: 'inc', header: 'Incurred', align: 'right', cell: (r) => lakh(r.position.incurred, cur) },
            { key: 'com', header: 'Committed', align: 'right', hideOnMobile: true, cell: (r) => lakh(r.position.openCommitments, cur) },
            { key: 'rem', header: 'Remaining', align: 'right', cell: (r) => <span className={cx(Number(r.position.remainingBudget) < 0 && 'font-semibold text-red-600')}>{lakh(r.position.remainingBudget, cur)}</span> },
            { key: 'used', header: 'Consumed', align: 'right', hideOnMobile: true, cell: (r) => formatPct(Number(r.position.approvedBudget) ? (Number(r.position.incurred) + Number(r.position.openCommitments)) / Number(r.position.approvedBudget) : null) },
            { key: 'eac', header: 'EAC', align: 'right', hideOnMobile: true, cell: (r) => lakh(r.position.eac, cur) },
            { key: 'alert', header: 'Alert', cell: (r) => <StatusBadge status={r.position.alert} /> },
          ]}
          footer={
            <tr className="bg-slate-50 font-semibold">
              <td className="px-3 py-2" colSpan={2}>Total</td>
              <td className="px-3 py-2 text-end tabular-nums">{inLakh(editing ? String(draftTotal) : t.originalBudget, cur)}</td>
              <td className="hidden px-3 py-2 text-end tabular-nums md:table-cell">{inLakh(t.contingency, cur)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{inLakh(t.approvedBudget, cur)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{inLakh(t.incurred, cur)}</td>
              <td className="hidden px-3 py-2 text-end tabular-nums md:table-cell">{inLakh(t.openCommitments, cur)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{inLakh(t.remainingBudget, cur)}</td>
              <td className="hidden px-3 py-2 md:table-cell" />
              <td className="hidden px-3 py-2 text-end tabular-nums md:table-cell">{inLakh(t.eac, cur)}</td>
              <td className="px-3 py-2"><StatusBadge status={t.alert} /></td>
            </tr>
          }
        />
      </Card>
      <Card className="mt-4" title="Recent revisions & transfers" actions={<Link to="/budget/revisions" className="text-xs font-medium text-brand-600 hover:underline">All</Link>}>
        {q.data.revisions.length === 0 ? (
          <p className="text-sm text-muted">No revisions yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {q.data.revisions.map((r) => (
              <li key={r.id}>
                <Link to={`/budget/revisions/${r.id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:bg-slate-50">
                  <span><span className="font-medium">{r.number}</span> · {r.title} <Badge>{humanize(r.type)}</Badge></span>
                  <span className="flex items-center gap-2">{money(r.totalDelta, cur)} <StatusBadge status={r.status} /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {fromBoq && <BudgetFromBoqDialog projectId={projectId} onClose={() => setFromBoq(false)} />}
      <ConfirmDialog open={confirmBaseline} onOpenChange={setConfirmBaseline} title="Baseline the original budget?" message={`The original budget of ${formatMoney(t.originalBudget, cur)} will be frozen. Later changes must go through approved budget revisions or transfers.`} confirmLabel="Baseline" loading={baseline.isPending} onConfirm={() => baseline.mutate()} />
    </>
  );
}

interface ForecastResp extends BudgetResp {
  evm: { physicalPct: string | null; plannedPct: string | null; pv: string | null; ev: string | null; ac: string; cpi: string | null; spi: string | null; notes: string[] };
  history: Array<{ periodCode: string; uncommittedEtc: string | null; eacSnapshot: string | null; entries: number }>;
  currentPeriod: string;
}

export function ForecastPage() {
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p', 'forecast', projectId], queryFn: () => api.get<ForecastResp>(`/projects/${projectId}/forecast`) });
  const [edit, setEdit] = useState<{ row: Row; method: string; etc: string; assumptions: string } | null>(null);
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/forecast`, { entries: [{ costCodeId: edit!.row.costCodeId, method: edit!.method, uncommittedEtc: edit!.method === 'MANUAL' ? edit!.etc : undefined, assumptions: edit!.assumptions || undefined }] }),
    onSuccess: () => { toast.success('Forecast updated for the current period'); setEdit(null); void qc.invalidateQueries({ queryKey: ['p'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!can('forecast.view')) return <PermissionDenied />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingBlock rows={8} />;
  const { total: t, evm } = q.data;
  const cur = q.data.currency ?? project?.currency ?? 'INR'; // the forecast endpoint does not send the currency
  return (
    <>
      <PageHeader title="Cost forecasting" subtitle={`ETC = open commitments + forecast uncommitted cost. EAC = cost incurred + ETC. Entries are recorded for period ${q.data.currentPeriod} and kept as history.`} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <KpiCard label="BAC" value={formatMoneyCompact(t.approvedBudget, cur)} />
        <KpiCard label="Cost incurred (AC)" value={formatMoneyCompact(t.incurred, cur)} />
        <KpiCard label="ETC" value={formatMoneyCompact(t.etc, cur)} />
        <KpiCard label="EAC" value={formatMoneyCompact(t.eac, cur)} tone={t.alert === 'CRITICAL' ? 'danger' : 'primary'} />
        <KpiCard label="Variance at completion" value={formatMoneyCompact(t.costVariance, cur)} sub={t.costVariancePct ? `${(Number(t.costVariancePct) * 100).toFixed(2)}%` : '—'} tone={Number(t.costVariance) < 0 ? 'danger' : 'success'} />
        <KpiCard label="CPI" value={evm.cpi ?? 'n/a'} sub={`EV ${evm.ev ? formatMoneyCompact(evm.ev, cur) : '—'}`} tone={evm.cpi && Number(evm.cpi) < 1 ? 'warning' : 'neutral'} />
        <KpiCard label="SPI" value={evm.spi ?? 'n/a'} sub={`PV ${evm.pv ? formatMoneyCompact(evm.pv, cur) : '—'}`} tone={evm.spi && Number(evm.spi) < 1 ? 'warning' : 'neutral'} />
      </div>
      {evm.notes.length > 0 && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{evm.notes.join(' ')}</p>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card bodyClassName="p-0" title="Forecast by cost code" className="lg:col-span-2" subtitle={`Amounts in ${cur === 'INR' ? '₹ lakh' : cur} · click a row to update its forecast (assumptions are required for manual forecasts).`}>
          <DataTable
            rows={q.data.rows}
            rowKey={(r) => r.costCodeId}
            dense
            onRowClick={can('forecast.manage') ? (r) => setEdit({ row: r, method: r.position.forecastMethod, etc: r.position.uncommittedEtc, assumptions: r.forecastAssumptions ?? '' }) : undefined}
            columns={[
              { key: 'code', header: 'Cost code', cell: (r) => <span><span className="block font-medium">{r.code}</span><span className="text-xs text-muted">{r.name}</span></span> },
              { key: 'bac', header: 'BAC', align: 'right', cell: (r) => lakh(r.position.approvedBudget, cur) },
              { key: 'inc', header: 'Incurred', align: 'right', hideOnMobile: true, cell: (r) => lakh(r.position.incurred, cur) },
              { key: 'com', header: 'Committed', align: 'right', hideOnMobile: true, cell: (r) => lakh(r.position.openCommitments, cur) },
              { key: 'unc', header: 'Uncommitted ETC', align: 'right', cell: (r) => lakh(r.position.uncommittedEtc, cur) },
              { key: 'eac', header: 'EAC', align: 'right', cell: (r) => lakh(r.position.eac, cur) },
              { key: 'cv', header: 'Variance', align: 'right', cell: (r) => <span className={cx(Number(r.position.costVariance) < 0 && 'font-semibold text-red-600')}>{lakh(r.position.costVariance, cur)}</span> },
              { key: 'm', header: 'Method', cell: (r) => <span title={r.forecastAssumptions ?? undefined}><Badge tone={r.position.forecastMethod === 'MANUAL' ? 'primary' : 'neutral'}>{r.position.forecastMethod === 'MANUAL' ? 'Manual' : 'Remaining budget'}</Badge>{r.forecastPeriod && <span className="ms-1 text-xs text-muted">{r.forecastPeriod}</span>}</span> },
            ]}
          />
        </Card>
        <ChartCard
          title="EAC history"
          subtitle="Sum of EAC snapshots for cost codes forecast in each period"
          table={{ columns: ['Period', 'Codes', 'EAC'], rows: q.data.history.map((h) => [h.periodCode, h.entries, formatMoneyCompact(h.eacSnapshot ?? '0', cur)]) }}
          chart={
            q.data.history.length === 0 ? (
              <p className="text-sm text-muted">No forecast history yet.</p>
            ) : (
              <div className="h-56">
                <ResponsiveContainer>
                  <LineChart data={q.data.history.map((h) => ({ period: h.periodCode, EAC: Number(h.eacSnapshot ?? 0) }))} margin={{ left: 4, right: 8, top: 8 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="period" {...axisProps} />
                    <YAxis tickFormatter={moneyTick} {...axisProps} width={64} />
                    <Tooltip content={<ChartTooltip />} />
                    <Line dataKey="EAC" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )
          }
        />
      </div>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={`Forecast — ${edit?.row.code} ${edit?.row.name}`} footer={<Button loading={save.isPending} onClick={() => save.mutate()}>Save forecast</Button>}>
        {edit && (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              Incurred {formatMoney(edit.row.position.incurred, cur)} · open commitments {formatMoney(edit.row.position.openCommitments, cur)} · remaining budget {formatMoney(edit.row.position.remainingBudget, cur)}
            </p>
            <Field label="Method">
              <Select options={[{ value: 'REMAINING_BUDGET', label: 'Remaining budget (default)' }, { value: 'MANUAL', label: 'Manual estimate' }]} value={edit.method} onChange={(e) => setEdit({ ...edit, method: e.target.value })} />
            </Field>
            {edit.method === 'MANUAL' && (
              <Field label="Uncommitted cost to complete" required>
                <Input inputMode="decimal" value={edit.etc} onChange={(e) => setEdit({ ...edit, etc: e.target.value })} />
              </Field>
            )}
            <Field label="Assumptions" required={edit.method === 'MANUAL'} help="Quantities, rates and sources used — reviewers rely on this.">
              <Textarea value={edit.assumptions} onChange={(e) => setEdit({ ...edit, assumptions: e.target.value })} />
            </Field>
            {edit.method === 'MANUAL' && edit.etc && (
              <p className="rounded-lg bg-slate-50 p-2 text-sm">
                New EAC ≈ <strong>{formatMoney(String(Number(edit.row.position.incurred) + Number(edit.row.position.openCommitments) + Number(edit.etc)), cur)}</strong> vs budget {formatMoney(edit.row.position.approvedBudget, cur)}
              </p>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

interface ReportResult {
  columns: Array<{ key: string; label: string; type?: string }>;
  rows: Array<Record<string, string>>;
}

export function CashFlowPage() {
  const projectId = useProjectId();
  const { project } = useAuth();
  const q = useQuery({ queryKey: ['p', 'report', 'cash-flow', projectId], queryFn: () => api.get<ReportResult>(`/projects/${projectId}/reports/cash-flow`) });
  const rows = q.data?.rows ?? [];
  const cur = project?.currency;
  const data = useMemo(() => rows.map((r) => ({ month: r.month, 'Planned inflow': Number(r.plannedInflow), 'Actual inflow': Number(r.actualInflow), 'Planned outflow': Number(r.plannedOutflow), 'Actual outflow': Number(r.actualOutflow), Cumulative: Number(r.cumulative) })), [rows]);
  if (q.error) return <ErrorState error={q.error} />;
  return (
    <>
      <PageHeader title="Cash flow" subtitle="Actual cash = approved payments (out) and receipts (in). Cost recognition, invoice value and certified amounts are tracked separately and do not appear here." actions={<Link to="/cash-flow/plan"><Button variant="outline">Edit plan</Button></Link>} />
      {!q.data ? (
        <LoadingBlock rows={6} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard
            title="Monthly inflow and outflow"
            legend={[{ label: 'Planned inflow', color: SERIES[0] }, { label: 'Actual inflow', color: SERIES[2] }, { label: 'Planned outflow', color: SERIES[1] }, { label: 'Actual outflow', color: SERIES[3] }]}
            table={{ columns: ['Month', 'Plan in', 'Actual in', 'Plan out', 'Actual out'], rows: rows.map((r) => [r.month, formatMoneyCompact(r.plannedInflow, cur), formatMoneyCompact(r.actualInflow, cur), formatMoneyCompact(r.plannedOutflow, cur), formatMoneyCompact(r.actualOutflow, cur)]) }}
            chart={
              <div className="h-72">
                <ResponsiveContainer>
                  <BarChart data={data} barGap={1} margin={{ left: 4, right: 8, top: 4 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="month" {...axisProps} />
                    <YAxis tickFormatter={moneyTick} {...axisProps} width={64} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: '#f1f4f9' }} />
                    <Bar dataKey="Planned inflow" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={10} />
                    <Bar dataKey="Actual inflow" fill={SERIES[2]} radius={[4, 4, 0, 0]} maxBarSize={10} />
                    <Bar dataKey="Planned outflow" fill={SERIES[1]} radius={[4, 4, 0, 0]} maxBarSize={10} />
                    <Bar dataKey="Actual outflow" fill={SERIES[3]} radius={[4, 4, 0, 0]} maxBarSize={10} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            }
          />
          <ChartCard
            title="Cumulative net cash position"
            subtitle="Actual receipts minus payments, cumulative"
            table={{ columns: ['Month', 'Net', 'Cumulative'], rows: rows.map((r) => [r.month, formatMoneyCompact(r.net, cur), formatMoneyCompact(r.cumulative, cur)]) }}
            chart={
              <div className="h-72">
                <ResponsiveContainer>
                  <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="month" {...axisProps} />
                    <YAxis tickFormatter={moneyTick} {...axisProps} width={64} />
                    <Tooltip content={<ChartTooltip />} />
                    <Line dataKey="Cumulative" stroke={SERIES[0]} strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            }
          />
          <Card bodyClassName="p-0" title="Cash flow table" className="lg:col-span-2">
            <DataTable<Record<string, string>> rows={rows} rowKey={(r) => r.month} dense columns={(q.data.columns ?? []).map((c, i) => ({ key: c.key, header: c.label, align: i ? 'right' : 'left', cell: (r) => (i ? formatMoney(r[c.key], cur) : r[c.key]) }))} empty={{ title: 'No cash plan or payments yet' }} />
          </Card>
        </div>
      )}
    </>
  );
}

interface LedgerRow {
  id: string;
  date: string;
  kind: string;
  amount: string;
  sourceType: string;
  sourceNumber: string | null;
  description: string | null;
  costCode: { code: string; name: string };
}

export function LedgerPage() {
  const projectId = useProjectId();
  const { project } = useAuth();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const filters = { costCodeId: params.get('costCodeId') ?? '', kind: params.get('kind') ?? '', sourceType: params.get('sourceType') ?? '' };
  const q = useQuery({ queryKey: ['p', 'ledger', projectId, filters, page], queryFn: () => api.get<Paged<LedgerRow> & { totals: Record<string, string>; net: string }>(`/projects/${projectId}/ledger`, { ...filters, page }) });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
    setPage(1);
  };
  const cur = project?.currency;
  return (
    <>
      <PageHeader title="Cost ledger" subtitle="Append-only record of every commitment, accrual and actual cost posting. Corrections appear as reversal entries." />
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <div className="w-64"><RefSelect source="costCodes" value={filters.costCodeId || null} placeholder="All cost codes" onChange={(v) => set('costCodeId', v ?? '')} /></div>
          <Select className="w-44" aria-label="Kind" options={['ACTUAL', 'ACCRUAL', 'COMMITMENT']} placeholder="All kinds" value={filters.kind} onChange={(e) => set('kind', e.target.value)} />
          <Select className="w-52" aria-label="Source" options={['PO', 'GRN', 'SUPPLIER_INVOICE', 'SUBCONTRACT', 'CONTRACTOR_BILL', 'EXPENSE', 'MPR', 'EQUIPMENT_LOG']} placeholder="All sources" value={filters.sourceType} onChange={(e) => set('sourceType', e.target.value)} />
          {q.data && (
            <div className="ms-auto flex flex-wrap gap-2 text-xs">
              {Object.entries(q.data.totals).map(([k, v]) => <Badge key={k}>{humanize(k)}: {formatMoneyCompact(v, cur)}</Badge>)}
            </div>
          )}
        </div>
        <DataTable
          rows={q.data?.items}
          loading={q.isLoading}
          error={q.error}
          rowKey={(r) => r.id}
          dense
          columns={[
            { key: 'date', header: 'Date', cell: (r) => formatDate(r.date) },
            { key: 'cc', header: 'Cost code', cell: (r) => r.costCode.code },
            { key: 'kind', header: 'Kind', cell: (r) => <Badge tone={r.kind === 'ACTUAL' ? 'success' : r.kind === 'ACCRUAL' ? 'info' : 'neutral'}>{humanize(r.kind)}</Badge> },
            { key: 'src', header: 'Source', cell: (r) => `${humanize(r.sourceType)} ${r.sourceNumber ?? ''}` },
            { key: 'desc', header: 'Description', hideOnMobile: true, cell: (r) => <span className="text-muted">{r.description}</span> },
            { key: 'amount', header: 'Amount', align: 'right', cell: (r) => <span className={cx(Number(r.amount) < 0 && 'text-red-600')}>{formatMoneyShort(r.amount, cur)}</span> },
          ]}
          pagination={q.data ? { page, pageSize: q.data.pageSize, total: q.data.total, onPage: setPage } : undefined}
        />
      </Card>
    </>
  );
}

interface BudgetPlan {
  lines: Array<{ costCodeId: string | null; code: string; name: string; category: string; items: number; direct: string; contingency: string; overhead: string; total: string }>;
  totals: { direct: string; contingency: string; overhead: string; budget: string; contractValue: string; margin: string | null; marginPct: string | null };
  markups: { contingencyPct: string; overheadPct: string };
  basis: { COST_RATE: number; ANALYSIS: number; BOQ_RATE: number };
  items: number;
  baselined: boolean;
  warnings: string[];
}

/** Preview and apply: the original budget per cost code from the BOQ's cost. */
function BudgetFromBoqDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ['p', 'budget-plan', projectId], queryFn: () => api.get<BudgetPlan>(`/projects/${projectId}/budget/from-boq`) });
  const apply = useMutation({
    mutationFn: () => api.post<BudgetPlan>(`/projects/${projectId}/budget/from-boq`),
    onSuccess: (r) => {
      toast.success(`Original budget built from the BOQ: ${formatMoney(r.totals.budget)}`);
      void qc.invalidateQueries({ queryKey: ['p'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const p = plan.data;
  const pct = (v: string) => `${(Number(v) * 100).toFixed(2).replace(/\.?0+$/, '')}%`;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title="Budget from the BOQ"
      description="Cost per cost code = quantity × cost rate (kept from the tender estimate, else the rate analysis). Contingency is added to each line; overhead goes to the overhead cost code. Profit is not budgeted: it is the margin. The draft budget is replaced."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!p || p.baselined || !p.items} loading={apply.isPending} onClick={() => apply.mutate()}>Replace the draft budget</Button></>}
    >
      {!p ? <LoadingBlock rows={5} /> : (
        <div className="space-y-3">
          {p.warnings.map((w) => <p key={w} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><TriangleAlert className="me-1 inline h-4 w-4" />{w}</p>)}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line text-start text-[11px] uppercase tracking-wide text-muted"><th className="py-2">Cost code</th><th className="py-2 text-end">Items</th><th className="py-2 text-end">Direct cost</th><th className="py-2 text-end">Contingency ({pct(p.markups.contingencyPct)})</th><th className="py-2 text-end">Overhead ({pct(p.markups.overheadPct)})</th><th className="py-2 text-end">Budget</th></tr></thead>
              <tbody>
                {p.lines.map((l) => (
                  <tr key={l.code} className="border-b border-line/60">
                    <td className="py-1.5"><span className="font-medium">{l.code}</span> {l.name}{!l.costCodeId && <Badge tone="warning" className="ms-1">new</Badge>}</td>
                    <td className="py-1.5 text-end">{l.items || '—'}</td>
                    <td className="py-1.5 text-end tabular-nums">{formatMoney(l.direct)}</td>
                    <td className="py-1.5 text-end tabular-nums">{formatMoney(l.contingency)}</td>
                    <td className="py-1.5 text-end tabular-nums">{formatMoney(l.overhead)}</td>
                    <td className="py-1.5 text-end font-medium tabular-nums">{formatMoney(l.total)}</td>
                  </tr>
                ))}
                <tr className="font-semibold"><td className="py-2">Total</td><td className="py-2 text-end">{p.items}</td><td className="py-2 text-end tabular-nums">{formatMoney(p.totals.direct)}</td><td className="py-2 text-end tabular-nums">{formatMoney(p.totals.contingency)}</td><td className="py-2 text-end tabular-nums">{formatMoney(p.totals.overhead)}</td><td className="py-2 text-end tabular-nums">{formatMoney(p.totals.budget)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 rounded-lg border border-line bg-slate-50 p-3 text-sm sm:grid-cols-3">
            <div><p className="text-xs text-muted">Contract value</p><p className="font-semibold">{formatMoney(p.totals.contractValue)}</p></div>
            <div><p className="text-xs text-muted">Budget (cost)</p><p className="font-semibold">{formatMoney(p.totals.budget)}</p></div>
            <div><p className="text-xs text-muted">Margin</p><p className={cx('font-semibold', p.totals.margin && Number(p.totals.margin) < 0 && 'text-red-700')}>{p.totals.margin ? `${formatMoney(p.totals.margin)} (${(Number(p.totals.marginPct) * 100).toFixed(1)}%)` : '—'}</p></div>
          </div>
          <p className="text-xs text-muted">Cost from: {p.basis.COST_RATE} item(s) tender cost rate · {p.basis.ANALYSIS} rate analysis · {p.basis.BOQ_RATE} BOQ rate.</p>
        </div>
      )}
    </Dialog>
  );
}
