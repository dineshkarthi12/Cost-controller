import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, BadgeCheck, Calculator, CornerUpLeft, FileDown, FlaskConical, GitCompare, History, IndianRupee, Plus, Ruler, Save, Send, Trash2, XCircle } from 'lucide-react';
import { D, ESTIMATE_BUCKETS, TENDER_PROJECT_TYPES, TENDER_STATUS_LABEL, type EstimateBucket, type TenderStatus } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDateTime, formatMoney } from '../../lib/format';
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Input, KpiCard, LoadingBlock, PermissionDenied, Select, StatusBadge, Textarea, cx } from '../../components/ui';
import { DataTable, type Column } from '../../components/data/DataTable';
import { PageHeader } from '../../components/layout/AppShell';

/* ------------------------------------------------------------------ types */

interface Totals {
  direct: string;
  contingency: string;
  overhead: string;
  totalCost: string;
  profit: string;
  total: string;
}
interface Markups {
  overheadPct: string;
  contingencyPct: string;
  profitPct: string;
}
interface EstItem {
  id: string;
  itemCode: string;
  description: string;
  section: string | null;
  unit: string;
  qty: string;
  unitRate: string;
  amount: string;
  split: Partial<Record<EstimateBucket, string>>;
  analysed: boolean;
}
interface Estimate {
  items: EstItem[];
  byBucket: Record<EstimateBucket, string>;
  bySection: Array<{ section: string; amount: string; items: number }>;
  markups: Markups;
  totals: Totals;
  builtUpArea: string | null;
  perSqft: { direct: string; total: string } | null;
  coverage: { items: number; analysed: number; analysedAmount: string };
}
interface Version {
  id: string;
  versionNo: number;
  label: string | null;
  note: string | null;
  directCost: string;
  grandTotal: string;
  builtUpArea: string | null;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'RETURNED' | 'REJECTED';
  approvedAt: string | null;
  createdAt: string;
  createdBy: { name: string };
}
const VERSION_STATUS: Record<Version['status'], string> = { DRAFT: 'Draft', SUBMITTED: 'Waiting for approval', APPROVED: 'Approved', RETURNED: 'Returned', REJECTED: 'Rejected' };
interface EstimateData {
  project: { id: string; code: string; name: string; status: string; projectType: string | null; builtUpArea: string | null };
  tender: { id: string; number: string; status: TenderStatus } | null;
  estimate: Estimate;
  materialsUsed: Array<{ id: string; code: string; name: string; unit: string; amount: string }>;
  versions: Version[];
  canManage: boolean;
}
type Diff = { from: string; to: string; difference: string };
interface Comparison {
  totals: Record<'direct' | 'contingency' | 'overhead' | 'profit' | 'total', Diff>;
  buckets: Array<{ bucket: EstimateBucket; from: string; to: string; difference: string }>;
  markups: { from: Markups; to: Markups };
  changed: Array<{ itemCode: string; description: string; unit: string; fromQty: string; toQty: string; fromRate: string; toRate: string; fromAmount: string; toAmount: string; difference: string }>;
  added: Array<{ itemCode: string; description: string; amount: string }>;
  removed: Array<{ itemCode: string; description: string; amount: string }>;
}

const pctText = (f: string | number) => `${D(f).times(100).toDecimalPlaces(2).toString()}%`;
const toFraction = (p: string) => (p.trim() ? D(p).div(100).toDecimalPlaces(6).toString() : '0');
const toPercent = (f: string) => D(f).times(100).toDecimalPlaces(4).toString();
const share = (part: string, whole: string) => (D(whole).isZero() ? '0.0' : D(part).div(D(whole)).times(100).toFixed(1));
const signed = (v: string) => `${D(v).gt(0) ? '+' : ''}${formatMoney(v)}`;
const diffTone = (v: string) => (D(v).gt(0) ? 'text-red-700' : D(v).lt(0) ? 'text-emerald-700' : 'text-muted');
const BUCKET_COLORS: Record<EstimateBucket, string> = { MATERIAL: 'bg-sky-500', LABOUR: 'bg-amber-500', EQUIPMENT: 'bg-violet-500', SUBCONTRACT: 'bg-teal-500', OTHER: 'bg-slate-400', UNANALYSED: 'bg-slate-300' };

function useEstimate() {
  const projectId = useProjectId();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['p', 'estimate', projectId], queryFn: () => api.get<EstimateData>(`/projects/${projectId}/estimate`), enabled: !!projectId && can('boq.view') });
  return { projectId, q };
}

function TenderNote({ data }: { data: EstimateData }) {
  if (data.tender && data.project.status === 'TENDER') return <p className="mb-4 text-sm text-muted">Estimate for tender <Link className="text-brand-700 underline" to={`/tenders/${data.tender.id}`}>{data.tender.number}</Link> ({TENDER_STATUS_LABEL[data.tender.status]}). BOQ rates are cost rates; overheads, contingency and profit are added here.</p>;
  if (data.project.status !== 'TENDER') return <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Project: its BOQ rates are contract (selling) rates, so markups here would be added on top of them. Use this for reference only{data.tender ? `; the tender's estimate is kept under Versions` : ''}.</p>;
  return null;
}

/* ------------------------------------------------------------------ summary */

export function EstimateSummaryPage() {
  const { can } = useAuth();
  const { projectId, q } = useEstimate();
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  if (!can('boq.view')) return <PermissionDenied />;
  if (q.isLoading || !q.data) return <LoadingBlock rows={8} />;
  const d = q.data;
  const e = d.estimate;
  const area = e.builtUpArea ? D(e.builtUpArea) : null;
  const perSqft = (v: string) => (area ? formatMoney(D(v).div(area).toFixed(2)) : '—');
  const rows: Array<{ key: string; label: string; amount: string; color?: string; strong?: boolean; markup?: boolean }> = [
    ...(Object.keys(ESTIMATE_BUCKETS) as EstimateBucket[]).filter((b) => b !== 'UNANALYSED' || !D(e.byBucket.UNANALYSED).isZero()).map((b) => ({ key: b, label: ESTIMATE_BUCKETS[b], amount: e.byBucket[b], color: BUCKET_COLORS[b] })),
    { key: 'direct', label: 'Direct cost', amount: e.totals.direct, strong: true },
    { key: 'contingency', label: `Contingency (${pctText(e.markups.contingencyPct)} of direct)`, amount: e.totals.contingency, markup: true },
    { key: 'overhead', label: `Overhead (${pctText(e.markups.overheadPct)} of direct)`, amount: e.totals.overhead, markup: true },
    { key: 'cost', label: 'Total cost', amount: e.totals.totalCost, strong: true },
    { key: 'profit', label: `Profit (${pctText(e.markups.profitPct)} of cost)`, amount: e.totals.profit, markup: true },
    { key: 'total', label: 'Estimate total', amount: e.totals.total, strong: true },
  ];
  const items = [...e.items].sort((a, b) => D(b.amount).cmp(D(a.amount)));
  const itemCols: Column<EstItem>[] = [
    { key: 'code', header: 'Item', cell: (i) => <span className="font-medium">{i.itemCode}</span> },
    { key: 'desc', header: 'Description', cell: (i) => <span className="line-clamp-2">{i.description}{!i.analysed && <Badge className="ml-1">No analysis</Badge>}</span> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (i) => `${Number(i.qty).toLocaleString('en-IN')} ${i.unit}`, hideOnMobile: true },
    { key: 'rate', header: 'Rate', align: 'right', cell: (i) => formatMoney(i.unitRate), hideOnMobile: true },
    { key: 'amt', header: 'Amount', align: 'right', cell: (i) => formatMoney(i.amount) },
    { key: 'share', header: '% of direct', align: 'right', cell: (i) => `${share(i.amount, e.totals.direct)}%`, hideOnMobile: true },
  ];
  return (
    <div>
      <PageHeader
        title="Estimate summary"
        subtitle={`${d.project.code} · ${d.project.name}. BOQ direct cost split by material, labour, equipment and subcontract (from the rate analysis), with overheads, contingency and profit.`}
        actions={
          <div className="flex shrink-0 flex-wrap gap-2">
            <ClientBoqButton projectId={projectId} versions={d.versions} />
            {d.canManage && <Button className="whitespace-nowrap" icon={<Save className="h-4 w-4" />} onClick={() => setSaving(true)}>Save as v{(d.versions[0]?.versionNo ?? 0) + 1}</Button>}
          </div>
        }
      />
      <TenderNote data={d} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Estimate total" value={formatMoney(e.totals.total)} icon={<IndianRupee className="h-5 w-5" />} sub={`Direct ${formatMoney(e.totals.direct)}`} />
        <KpiCard label="Cost per sqft" value={e.perSqft ? formatMoney(e.perSqft.total) : '—'} icon={<Ruler className="h-5 w-5" />} sub={e.builtUpArea ? `${Number(e.builtUpArea).toLocaleString('en-IN')} sqft · direct ${formatMoney(e.perSqft!.direct)}` : 'Enter the built-up area below'} />
        <KpiCard label="Markup on direct cost" value={D(e.totals.direct).isZero() ? '—' : `${D(e.totals.total).div(e.totals.direct).minus(1).times(100).toFixed(1)}%`} icon={<Calculator className="h-5 w-5" />} sub={`Profit ${formatMoney(e.totals.profit)}`} />
        <KpiCard label="Items with rate analysis" value={`${e.coverage.analysed} / ${e.coverage.items}`} tone={e.coverage.analysed < e.coverage.items ? 'warning' : 'success'} sub={`${share(e.coverage.analysedAmount, e.totals.direct)}% of direct cost split by component`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card title="Cost build-up" subtitle="Amount, share of the estimate and per sqft">
          <div className="mb-4 flex h-4 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            {(Object.keys(ESTIMATE_BUCKETS) as EstimateBucket[]).map((b) => <div key={b} className={BUCKET_COLORS[b]} style={{ width: `${share(e.byBucket[b], e.totals.total)}%` }} />)}
            <div className="bg-rose-400" style={{ width: `${share(D(e.totals.total).minus(e.totals.direct).toString(), e.totals.total)}%` }} />
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted"><th className="py-2">Head</th><th className="py-2 text-right">Amount</th><th className="py-2 text-right">% of total</th><th className="py-2 text-right">Per sqft</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={cx('border-b border-line/60', r.strong && 'bg-slate-50 font-semibold')}>
                  <td className="py-2">{r.color && <span className={cx('mr-2 inline-block h-2.5 w-2.5 rounded-sm', r.color)} />}{r.markup && <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm bg-rose-400" />}{r.label}</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(r.amount)}</td>
                  <td className="py-2 text-right tabular-nums">{share(r.amount, e.totals.total)}%</td>
                  <td className="py-2 text-right tabular-nums">{perSqft(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!D(e.byBucket.UNANALYSED).isZero() && <p className="mt-2 text-xs text-muted">“Not analysed”: BOQ items with neither a rate analysis nor a cost code to classify them.</p>}
        </Card>
        <MarkupsCard data={d} projectId={projectId} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_1.6fr]">
        <Card title="By section">
          <ul className="space-y-2 text-sm">
            {e.bySection.map((s) => (
              <li key={s.section}>
                <div className="flex justify-between"><span>{s.section} <span className="text-xs text-muted">({s.items})</span></span><span className="tabular-nums">{formatMoney(s.amount)}</span></div>
                <div className="mt-1 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-brand-500" style={{ width: `${share(s.amount, e.totals.direct)}%` }} /></div>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="BOQ items by value" actions={items.length > 12 && <Button size="sm" variant="ghost" onClick={() => setShowAll(!showAll)}>{showAll ? 'Top 12' : `All ${items.length}`}</Button>}>
          <DataTable columns={itemCols} rows={showAll ? items : items.slice(0, 12)} rowKey={(i) => i.id} dense empty={{ title: 'No BOQ items yet' }} />
        </Card>
      </div>
      {saving && <SaveVersionDialog projectId={projectId} next={(d.versions[0]?.versionNo ?? 0) + 1} onClose={() => setSaving(false)} />}
    </div>
  );
}

function MarkupsCard({ data, projectId }: { data: EstimateData; projectId: string }) {
  const qc = useQueryClient();
  const m = data.estimate.markups;
  const [f, setF] = useState({ overhead: toPercent(m.overheadPct), contingency: toPercent(m.contingencyPct), profit: toPercent(m.profitPct), area: data.project.builtUpArea ? String(Number(data.project.builtUpArea)) : '', type: data.project.projectType ?? '' });
  useEffect(() => setF({ overhead: toPercent(m.overheadPct), contingency: toPercent(m.contingencyPct), profit: toPercent(m.profitPct), area: data.project.builtUpArea ? String(Number(data.project.builtUpArea)) : '', type: data.project.projectType ?? '' }), [m.overheadPct, m.contingencyPct, m.profitPct, data.project.builtUpArea, data.project.projectType]);
  const save = useMutation({
    mutationFn: () => api.put(`/projects/${projectId}/estimate/settings`, { overheadPct: toFraction(f.overhead), contingencyPct: toFraction(f.contingency), profitPct: toFraction(f.profit), builtUpArea: f.area || null, projectType: f.type || null }),
    onSuccess: () => {
      toast.success('Markups saved');
      void qc.invalidateQueries({ queryKey: ['p', 'estimate'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const ro = !data.canManage;
  const n = (v: string) => v.replace(/[^\d.]/g, '');
  return (
    <Card title="Markups" subtitle="Contingency and overhead on the direct cost; profit on the total cost.">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Contingency %" htmlFor="mk-c"><Input id="mk-c" inputMode="decimal" value={f.contingency} disabled={ro} onChange={(e) => setF({ ...f, contingency: n(e.target.value) })} /></Field>
        <Field label="Overhead %" htmlFor="mk-o"><Input id="mk-o" inputMode="decimal" value={f.overhead} disabled={ro} onChange={(e) => setF({ ...f, overhead: n(e.target.value) })} /></Field>
        <Field label="Profit %" htmlFor="mk-p"><Input id="mk-p" inputMode="decimal" value={f.profit} disabled={ro} onChange={(e) => setF({ ...f, profit: n(e.target.value) })} /></Field>
        <Field label="Built-up area (sqft)" htmlFor="mk-a" className="sm:col-span-2"><Input id="mk-a" inputMode="decimal" value={f.area} disabled={ro} onChange={(e) => setF({ ...f, area: n(e.target.value) })} /></Field>
        <Field label="Type of project" htmlFor="mk-t"><Select id="mk-t" options={[{ value: '', label: 'Not set' }, ...Object.entries(TENDER_PROJECT_TYPES).map(([value, label]) => ({ value, label }))]} value={f.type} disabled={ro} onChange={(e) => setF({ ...f, type: e.target.value })} /></Field>
      </div>
      {!ro && <div className="mt-3 flex justify-end"><Button icon={<Save className="h-4 w-4" />} loading={save.isPending} onClick={() => save.mutate()}>Save markups</Button></div>}
    </Card>
  );
}

function SaveVersionDialog({ projectId, next, onClose }: { projectId: string; next: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => api.post<Version>(`/projects/${projectId}/estimate/versions`, { label: label || null, note: note || null }),
    onSuccess: (v) => {
      toast.success(`Saved as v${v.versionNo}: ${formatMoney(v.grandTotal)}`);
      void qc.invalidateQueries({ queryKey: ['p', 'estimate'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Save estimate as v${next}`} description="Keeps today’s BOQ, rates, split and markups, to compare with later versions." footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save v{next}</Button></>}>
      <div className="space-y-3">
        <Field label="Label" htmlFor="v-label"><Input id="v-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="After addendum 2 / Revised steel rate" /></Field>
        <Field label="Note" htmlFor="v-note"><Textarea id="v-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ what-if */

interface Adj {
  key: string;
  kind: 'MATERIAL' | 'COMPONENT';
  target: string;
  pct: string;
}
interface WhatIfResult {
  base: { totals: Totals; perSqft: { total: string } | null; byBucket: Record<EstimateBucket, string> };
  whatIf: { totals: Totals; perSqft: { total: string } | null; byBucket: Record<EstimateBucket, string>; markups: Markups };
  comparison: Comparison & { changedCount: number };
  itemsWithoutAnalysis: number;
}
let adjSeq = 0;

export function WhatIfPage() {
  const { can } = useAuth();
  const { projectId, q } = useEstimate();
  const [adj, setAdj] = useState<Adj[]>([]);
  const [mk, setMk] = useState({ overhead: '', contingency: '', profit: '' });
  const run = useMutation({
    mutationFn: () => {
      const materials: Record<string, string> = {};
      const components: Record<string, string> = {};
      for (const a of adj) if (a.target && a.pct && a.pct !== '-') (a.kind === 'MATERIAL' ? materials : components)[a.target] = D(a.pct).div(100).toDecimalPlaces(6).toString();
      const markups: Record<string, string> = {};
      if (mk.overhead) markups.overheadPct = toFraction(mk.overhead);
      if (mk.contingency) markups.contingencyPct = toFraction(mk.contingency);
      if (mk.profit) markups.profitPct = toFraction(mk.profit);
      return api.post<WhatIfResult>(`/projects/${projectId}/estimate/what-if`, { materials, components, markups });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const key = JSON.stringify([adj, mk]);
  useEffect(() => {
    if (!projectId) return;
    const t = setTimeout(() => run.mutate(), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, projectId]);
  if (!can('boq.view')) return <PermissionDenied />;
  if (q.isLoading || !q.data) return <LoadingBlock rows={6} />;
  const d = q.data;
  const r = run.data;
  const add = (a: Partial<Adj>) => setAdj([...adj, { key: `a${++adjSeq}`, kind: 'MATERIAL', target: '', pct: '10', ...a }]);
  const set = (k: string, p: Partial<Adj>) => setAdj(adj.map((a) => (a.key === k ? { ...a, ...p } : a)));
  const materialOptions = [{ value: '', label: 'Choose material…' }, ...d.materialsUsed.map((m) => ({ value: m.id, label: `${m.code} — ${m.name} (${formatMoney(m.amount)})` }))];
  const componentOptions = [{ value: '', label: 'Choose component…' }, ...(Object.keys(ESTIMATE_BUCKETS) as EstimateBucket[]).map((b) => ({ value: b, label: ESTIMATE_BUCKETS[b] }))];
  return (
    <div>
      <PageHeader title="What-if" subtitle="Try price changes without touching the estimate: “steel 10 % up”, “labour 5 % up”, “profit 12 %”. Nothing is saved." />
      <TenderNote data={d} />
      <div className="grid gap-4 xl:grid-cols-[1fr_1.5fr]">
        <Card title={<span className="flex items-center gap-2"><FlaskConical className="h-4 w-4" />Changes</span>}>
          {d.materialsUsed.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {d.materialsUsed.slice(0, 4).map((m) => <Button key={m.id} size="sm" variant="outline" onClick={() => add({ kind: 'MATERIAL', target: m.id, pct: '10' })}>{m.name} +10%</Button>)}
              <Button size="sm" variant="outline" onClick={() => add({ kind: 'COMPONENT', target: 'LABOUR', pct: '5' })}>Labour +5%</Button>
            </div>
          )}
          <ul className="space-y-2">
            {adj.map((a) => (
              <li key={a.key} className="grid grid-cols-[110px_1fr_80px_32px] items-center gap-2">
                <Select aria-label="Change type" className="h-9 text-xs" options={[{ value: 'MATERIAL', label: 'Material' }, { value: 'COMPONENT', label: 'Component' }]} value={a.kind} onChange={(e) => set(a.key, { kind: e.target.value as Adj['kind'], target: '' })} />
                <Select aria-label="What changes" className="h-9 text-xs" options={a.kind === 'MATERIAL' ? materialOptions : componentOptions} value={a.target} onChange={(e) => set(a.key, { target: e.target.value })} />
                <div className="relative"><Input aria-label="Change percent" inputMode="decimal" className="h-9 pr-6 text-right" value={a.pct} onChange={(e) => set(a.key, { pct: e.target.value.replace(/[^\d.-]/g, '') })} /><span className="absolute right-2 top-2 text-xs text-muted">%</span></div>
                <Button size="sm" variant="ghost" className="text-red-600" aria-label="Remove change" onClick={() => setAdj(adj.filter((x) => x.key !== a.key))}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="outline" className="mt-2" icon={<Plus className="h-4 w-4" />} onClick={() => add({})}>Add a change</Button>
          <p className="mt-3 text-xs text-muted">Use a minus for a drop (−5). A material change moves the items whose rate analysis uses it; a component change also moves items without analysis that are classified by cost code.</p>
          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3">
            <Field label={`Contingency % (now ${pctText(d.estimate.markups.contingencyPct)})`} htmlFor="wi-c"><Input id="wi-c" inputMode="decimal" value={mk.contingency} placeholder="—" onChange={(e) => setMk({ ...mk, contingency: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
            <Field label={`Overhead % (now ${pctText(d.estimate.markups.overheadPct)})`} htmlFor="wi-o"><Input id="wi-o" inputMode="decimal" value={mk.overhead} placeholder="—" onChange={(e) => setMk({ ...mk, overhead: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
            <Field label={`Profit % (now ${pctText(d.estimate.markups.profitPct)})`} htmlFor="wi-p"><Input id="wi-p" inputMode="decimal" value={mk.profit} placeholder="—" onChange={(e) => setMk({ ...mk, profit: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          </div>
        </Card>
        <div className="space-y-4">
          {!r ? <Card><LoadingBlock rows={4} /></Card> : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <KpiCard label="Estimate now" value={formatMoney(r.base.totals.total)} sub={r.base.perSqft ? `${formatMoney(r.base.perSqft.total)} / sqft` : undefined} />
                <KpiCard label="With these changes" value={formatMoney(r.whatIf.totals.total)} tone="primary" sub={r.whatIf.perSqft ? `${formatMoney(r.whatIf.perSqft.total)} / sqft` : undefined} />
                <KpiCard label="Difference" value={<span className={diffTone(r.comparison.totals.total.difference)}>{signed(r.comparison.totals.total.difference)}</span>} tone={D(r.comparison.totals.total.difference).gt(0) ? 'danger' : 'success'} sub={D(r.base.totals.total).isZero() ? undefined : `${share(r.comparison.totals.total.difference, r.base.totals.total)}% of the estimate`} />
              </div>
              <ComparisonTables c={r.comparison} limit={15} />
              {r.itemsWithoutAnalysis > 0 && adj.some((a) => a.kind === 'MATERIAL') && <p className="text-xs text-muted">{r.itemsWithoutAnalysis} BOQ item(s) have no rate analysis, so material changes do not reach them.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ comparison tables (what-if and versions) */

function ComparisonTables({ c, limit }: { c: Comparison; limit?: number }) {
  const heads: Array<[keyof Comparison['totals'], string]> = [['direct', 'Direct cost'], ['contingency', 'Contingency'], ['overhead', 'Overhead'], ['profit', 'Profit'], ['total', 'Estimate total']];
  const changed = limit ? c.changed.slice(0, limit) : c.changed;
  return (
    <>
      <Card title="Totals">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted"><th className="py-2">Head</th><th className="py-2 text-right">From</th><th className="py-2 text-right">To</th><th className="py-2 text-right">Difference</th></tr></thead>
          <tbody>
            {heads.map(([k, label]) => (
              <tr key={k} className={cx('border-b border-line/60', k === 'total' && 'font-semibold')}><td className="py-1.5">{label}</td><td className="py-1.5 text-right tabular-nums">{formatMoney(c.totals[k].from)}</td><td className="py-1.5 text-right tabular-nums">{formatMoney(c.totals[k].to)}</td><td className={cx('py-1.5 text-right tabular-nums', diffTone(c.totals[k].difference))}>{signed(c.totals[k].difference)}</td></tr>
            ))}
            {c.buckets.filter((b) => !D(b.difference).isZero()).map((b) => (
              <tr key={b.bucket} className="text-xs text-muted"><td className="py-1 pl-3">{ESTIMATE_BUCKETS[b.bucket]}</td><td className="py-1 text-right tabular-nums">{formatMoney(b.from)}</td><td className="py-1 text-right tabular-nums">{formatMoney(b.to)}</td><td className={cx('py-1 text-right tabular-nums', diffTone(b.difference))}>{signed(b.difference)}</td></tr>
            ))}
          </tbody>
        </table>
        {JSON.stringify(c.markups.from) !== JSON.stringify(c.markups.to) && (
          <p className="mt-2 text-xs text-muted">Markups: contingency {pctText(c.markups.from.contingencyPct)} → {pctText(c.markups.to.contingencyPct)}, overhead {pctText(c.markups.from.overheadPct)} → {pctText(c.markups.to.overheadPct)}, profit {pctText(c.markups.from.profitPct)} → {pctText(c.markups.to.profitPct)}</p>
        )}
      </Card>
      <Card title={`Items changed (${c.changed.length})`} subtitle={limit && c.changed.length > limit ? `Largest ${limit} shown` : undefined}>
        {!changed.length ? <p className="text-sm text-muted">No item changed.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted"><th className="py-2">Item</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Rate</th><th className="py-2 text-right">Amount</th><th className="py-2 text-right">Difference</th></tr></thead>
              <tbody>
                {changed.map((x) => (
                  <tr key={x.itemCode} className="border-b border-line/60 align-top">
                    <td className="py-1.5"><span className="font-medium">{x.itemCode}</span> <span className="text-xs text-muted">{x.description.slice(0, 60)}</span></td>
                    <td className="py-1.5 text-right tabular-nums">{D(x.fromQty).eq(x.toQty) ? Number(x.toQty).toLocaleString('en-IN') : <span>{Number(x.fromQty).toLocaleString('en-IN')} <ArrowRight className="inline h-3 w-3" /> {Number(x.toQty).toLocaleString('en-IN')}</span>}</td>
                    <td className="py-1.5 text-right tabular-nums">{D(x.fromRate).eq(x.toRate) ? formatMoney(x.toRate) : <span>{formatMoney(x.fromRate)} <ArrowRight className="inline h-3 w-3" /> {formatMoney(x.toRate)}</span>}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatMoney(x.toAmount)}</td>
                    <td className={cx('py-1.5 text-right tabular-nums', diffTone(x.difference))}>{signed(x.difference)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(c.added.length > 0 || c.removed.length > 0) && (
          <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            {c.added.length > 0 && <div><p className="mb-1 text-xs font-semibold text-emerald-700">Added ({c.added.length})</p><ul className="space-y-0.5">{c.added.map((x) => <li key={x.itemCode}>{x.itemCode} · {x.description.slice(0, 50)} <span className="tabular-nums text-muted">{formatMoney(x.amount)}</span></li>)}</ul></div>}
            {c.removed.length > 0 && <div><p className="mb-1 text-xs font-semibold text-red-700">Removed ({c.removed.length})</p><ul className="space-y-0.5">{c.removed.map((x) => <li key={x.itemCode}>{x.itemCode} · {x.description.slice(0, 50)} <span className="tabular-nums text-muted">{formatMoney(x.amount)}</span></li>)}</ul></div>}
          </div>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ versions */

export function EstimateVersionsPage() {
  const { can } = useAuth();
  const { projectId, q } = useEstimate();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('current');
  const [saving, setSaving] = useState(false);
  const [params, setParams] = useSearchParams();
  const selected = params.get('v');
  const versions = useMemo(() => q.data?.versions ?? [], [q.data]);
  // Start with the last change: previous version → latest version (or v1 → current when there is one version).
  useEffect(() => {
    if (from || !versions.length) return;
    if (versions.length > 1) {
      setFrom(versions[1].id);
      setTo(versions[0].id);
    } else setFrom(versions[0].id);
  }, [versions, from]);
  const cmp = useQuery({ queryKey: ['p', 'estimate-compare', projectId, from, to], queryFn: () => api.get<Comparison & { from: string; to: string }>(`/projects/${projectId}/estimate/compare`, { from, to }), enabled: !!projectId && !!from && !!to && from !== to });
  if (!can('boq.view')) return <PermissionDenied />;
  if (q.isLoading || !q.data) return <LoadingBlock rows={6} />;
  const d = q.data;
  const options = [{ value: 'current', label: 'Current estimate' }, ...versions.map((v) => ({ value: v.id, label: `v${v.versionNo}${v.label ? ` · ${v.label}` : ''}` }))];
  const cols: Column<Version>[] = [
    { key: 'v', header: 'Version', cell: (v) => <span className="font-medium">v{v.versionNo}</span> },
    { key: 'label', header: 'Label / note', cell: (v) => <span>{v.label ?? '—'}{v.note && <span className="block text-xs text-muted">{v.note}</span>}</span> },
    { key: 'direct', header: 'Direct cost', align: 'right', cell: (v) => formatMoney(v.directCost), hideOnMobile: true },
    { key: 'total', header: 'Estimate total', align: 'right', cell: (v) => <span className="font-semibold">{formatMoney(v.grandTotal)}</span> },
    { key: 'sqft', header: 'Per sqft', align: 'right', cell: (v) => (v.builtUpArea ? formatMoney(D(v.grandTotal).div(v.builtUpArea).toFixed(2)) : '—'), hideOnMobile: true },
    { key: 'status', header: 'Approval', cell: (v) => <StatusBadge status={v.status} label={VERSION_STATUS[v.status]} /> },
    { key: 'by', header: 'Saved', cell: (v) => <span className="text-xs">{v.createdBy.name}<span className="block text-muted">{formatDateTime(v.createdAt)}</span></span>, hideOnMobile: true },
  ];
  const sel = versions.find((v) => v.id === selected) ?? null;
  return (
    <div>
      <PageHeader
        title="Estimate versions"
        subtitle="v1, v2, v3… each keeps the BOQ, rates, split and markups of its day. Send a version for approval (estimation head, then project director); the tender goes out at the approved version."
        actions={
          <div className="flex shrink-0 flex-wrap gap-2">
            <ClientBoqButton projectId={projectId} versions={versions} />
            {d.canManage && <Button className="whitespace-nowrap" icon={<Save className="h-4 w-4" />} onClick={() => setSaving(true)}>Save as v{(versions[0]?.versionNo ?? 0) + 1}</Button>}
          </div>
        }
      />
      <Card title={<span className="flex items-center gap-2"><History className="h-4 w-4" />Versions</span>} subtitle="Click a version for its approval." className="mb-4">
        <DataTable columns={cols} rows={versions} rowKey={(v) => v.id} dense onRowClick={(v) => setParams({ v: v.id })} empty={{ title: 'No versions yet', description: 'Save the estimate as v1, then send it for approval.' }} />
      </Card>
      {sel && <ApprovalPanel key={sel.id + sel.status} projectId={projectId} version={sel} canManage={d.canManage} onClose={() => setParams({})} />}
      {versions.length > 0 && (
        <>
          <Card className="mb-4" title={<span className="flex items-center gap-2"><GitCompare className="h-4 w-4" />Compare</span>}>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="From" htmlFor="cmp-from"><Select id="cmp-from" className="w-64" options={options} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <ArrowRight className="mb-2.5 h-4 w-4 text-muted" />
              <Field label="To" htmlFor="cmp-to"><Select id="cmp-to" className="w-64" options={options} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </div>
          </Card>
          {from === to ? <EmptyState title="Choose two different estimates" /> : cmp.isLoading || !cmp.data ? <LoadingBlock rows={4} /> : <div className="space-y-4"><ComparisonTables c={cmp.data} /></div>}
        </>
      )}
      {saving && <SaveVersionDialog projectId={projectId} next={(versions[0]?.versionNo ?? 0) + 1} onClose={() => setSaving(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ past project compare */

interface Bench {
  projectType: string | null;
  thisPerSqft: string | null;
  rows: Array<{ kind: 'TENDER' | 'PROJECT'; id: string; label: string; status: string; area: string; value: string; basis: string; perSqft: string; eacPerSqft: string | null; link: string }>;
  summary: { count: number; min: string; max: string; average: string; thisVsAverage: string | null } | null;
}

export function EstimateBenchmarksPage() {
  const { can } = useAuth();
  const { projectId, q } = useEstimate();
  const b = useQuery({ queryKey: ['p', 'estimate-bench', projectId], queryFn: () => api.get<Bench>(`/projects/${projectId}/estimate/benchmarks`), enabled: !!projectId && can('boq.view') });
  if (!can('boq.view')) return <PermissionDenied />;
  if (b.isLoading || !b.data || !q.data) return <LoadingBlock rows={6} />;
  const x = b.data;
  const max = Math.max(...x.rows.map((r) => Number(r.perSqft)), Number(x.thisPerSqft ?? 0), 1);
  const typeLabel = x.projectType ? TENDER_PROJECT_TYPES[x.projectType as keyof typeof TENDER_PROJECT_TYPES] : null;
  return (
    <div>
      <PageHeader title="Compare with past projects" subtitle={typeLabel ? `Cost per sqft of ${typeLabel.toLowerCase()} tenders and projects beside this estimate.` : 'Cost per sqft of projects of the same type.'} />
      {!x.projectType ? (
        <EmptyState title="Set the type of project first" description="Choose the type and built-up area under Estimate → Summary → Markups, then similar projects show here." />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="This estimate" value={x.thisPerSqft ? `${formatMoney(x.thisPerSqft)} / sqft` : '—'} tone="primary" sub={x.thisPerSqft ? undefined : 'Enter the built-up area'} />
            <KpiCard label="Average of similar" value={x.summary ? formatMoney(x.summary.average) : '—'} sub={x.summary ? `${x.summary.count} tender(s) / project(s)` : 'None with an area yet'} />
            <KpiCard label="Range" value={x.summary ? `${formatMoney(x.summary.min)} – ${formatMoney(x.summary.max)}` : '—'} tone="neutral" />
            <KpiCard label="This vs average" value={x.summary?.thisVsAverage ? `${D(x.summary.thisVsAverage).gt(0) ? '+' : ''}${D(x.summary.thisVsAverage).times(100).toFixed(1)}%` : '—'} tone={x.summary?.thisVsAverage ? (Math.abs(Number(x.summary.thisVsAverage)) > 0.15 ? 'warning' : 'success') : 'neutral'} sub="More than ±15 % is worth a second look" />
          </div>
          <Card>
            {!x.rows.length ? <EmptyState title={`No other ${typeLabel?.toLowerCase()} tenders or projects with a built-up area yet`} description="Set the type and area on tenders and projects to build up the comparison." /> : (
              <ul className="space-y-3">
                {x.thisPerSqft && (
                  <li>
                    <div className="flex justify-between text-sm font-semibold"><span>This estimate · {q.data.project.code}</span><span className="tabular-nums">{formatMoney(x.thisPerSqft)} / sqft</span></div>
                    <div className="mt-1 h-2.5 rounded bg-slate-100"><div className="h-2.5 rounded bg-brand-600" style={{ width: `${(Number(x.thisPerSqft) / max) * 100}%` }} /></div>
                  </li>
                )}
                {x.rows.map((r) => (
                  <li key={`${r.kind}-${r.id}`}>
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <span>{r.kind === 'PROJECT' && !can('project.view') ? <span className="font-medium">{r.label}</span> : <Link className="text-brand-700 hover:underline" to={r.link}>{r.label}</Link>} <Badge>{r.kind === 'TENDER' ? `Tender · ${TENDER_STATUS_LABEL[r.status as TenderStatus] ?? r.status}` : `Project · ${r.status.toLowerCase()}`}</Badge> <span className="text-xs text-muted">{Number(r.area).toLocaleString('en-IN')} sqft · {r.basis} {formatMoney(r.value)}</span></span>
                      <span className="tabular-nums">{formatMoney(r.perSqft)} / sqft{r.eacPerSqft && <span className="ml-2 text-xs text-muted">forecast cost {formatMoney(r.eacPerSqft)}</span>}</span>
                    </div>
                    <div className="mt-1 h-2.5 rounded bg-slate-100"><div className={cx('h-2.5 rounded', r.kind === 'TENDER' ? 'bg-sky-400' : 'bg-teal-500')} style={{ width: `${(Number(r.perSqft) / max) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <p className="mt-2 text-xs text-muted">Tenders: quoted value (or their estimate) ÷ built-up area. Projects: contract value ÷ built-up area, with the forecast final cost (EAC) per sqft where a budget exists.</p>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ approval of a version */

interface ApprovalInfo {
  history: Array<{ id: string; status: string; submittedAt: string; submittedBy: string; currentStepNo: number; steps: Array<{ stepNo: number; name: string }>; actions: Array<{ id: string; stepNo: number; action: string; comment: string | null; actorName: string; createdAt: string }> }>;
  pendingRequestId: string | null;
  canDecide: boolean;
  mySubmission: boolean;
}

function ApprovalPanel({ projectId, version, canManage, onClose }: { projectId: string; version: Version; canManage: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const info = useQuery({ queryKey: ['p', 'estimate-approval', projectId, version.id, version.status], queryFn: () => api.get<ApprovalInfo>(`/projects/${projectId}/estimate/versions/${version.id}/approvals`) });
  const done = (msg: string) => {
    toast.success(msg);
    setComment('');
    void qc.invalidateQueries({ queryKey: ['p', 'estimate'] });
    void qc.invalidateQueries({ queryKey: ['p', 'estimate-approval'] });
  };
  const submit = useMutation({ mutationFn: () => api.post(`/projects/${projectId}/estimate/versions/${version.id}/submit`, { comment: comment || undefined }), onSuccess: () => done(`v${version.versionNo} sent for approval`), onError: (e: Error) => toast.error(e.message) });
  const decide = useMutation({
    mutationFn: (action: 'approve' | 'return' | 'reject' | 'withdraw') => api.post(`/approvals/${info.data!.pendingRequestId}/${action}`, { comment: comment || undefined }),
    onSuccess: (_r, a) => done(a === 'approve' ? 'Approved' : a === 'return' ? 'Returned to the estimator' : a === 'reject' ? 'Rejected' : 'Withdrawn'),
    onError: (e: Error) => toast.error(e.message),
  });
  const last = info.data?.history[info.data.history.length - 1];
  const canSubmit = canManage && (version.status === 'DRAFT' || version.status === 'RETURNED');
  return (
    <Card className="mb-4" title={<span className="flex flex-wrap items-center gap-2">v{version.versionNo}{version.label ? ` · ${version.label}` : ''} <StatusBadge status={version.status} label={VERSION_STATUS[version.status]} /></span>} subtitle={`Estimate total ${formatMoney(version.grandTotal)}`} actions={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      {info.isLoading ? <LoadingBlock rows={3} /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            {last ? (
              <ol className="space-y-2 text-sm">
                {last.steps.map((st) => {
                  const acts = last.actions.filter((a) => a.stepNo === st.stepNo);
                  const isCurrent = last.status === 'PENDING' && last.currentStepNo === st.stepNo;
                  return (
                    <li key={st.stepNo} className={cx('rounded-lg border p-2', isCurrent ? 'border-amber-300 bg-amber-50' : 'border-line')}>
                      <p className="font-medium">{st.stepNo}. {st.name} {isCurrent && <Badge tone="warning">Waiting</Badge>}</p>
                      {acts.map((a) => <p key={a.id} className="text-xs text-muted">{a.action.toLowerCase()} by {a.actorName}, {formatDateTime(a.createdAt)}{a.comment ? ` — “${a.comment}”` : ''}</p>)}
                    </li>
                  );
                })}
                <li className="text-xs text-muted">Sent by {last.submittedBy}, {formatDateTime(last.submittedAt)}{last.actions[0]?.comment ? ` — “${last.actions[0].comment}”` : ''}</li>
              </ol>
            ) : <p className="text-sm text-muted">Not sent for approval yet.</p>}
          </div>
          <div className="space-y-3">
            {(canSubmit || info.data?.canDecide || (info.data?.mySubmission && info.data.pendingRequestId)) && (
              <Field label={info.data?.canDecide ? 'Comment (needed to return or reject)' : 'Comment (optional)'} htmlFor="ap-c"><Textarea id="ap-c" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
            )}
            <div className="flex flex-wrap gap-2">
              {canSubmit && <Button icon={<Send className="h-4 w-4" />} loading={submit.isPending} onClick={() => submit.mutate()}>Send for approval</Button>}
              {info.data?.canDecide && (
                <>
                  <Button icon={<BadgeCheck className="h-4 w-4" />} loading={decide.isPending && decide.variables === 'approve'} onClick={() => decide.mutate('approve')}>Approve</Button>
                  <Button variant="outline" icon={<CornerUpLeft className="h-4 w-4" />} disabled={!comment.trim()} onClick={() => decide.mutate('return')}>Return</Button>
                  <Button variant="outline" className="text-red-700" icon={<XCircle className="h-4 w-4" />} disabled={!comment.trim()} onClick={() => decide.mutate('reject')}>Reject</Button>
                </>
              )}
              {info.data?.mySubmission && info.data.pendingRequestId && <Button variant="outline" onClick={() => decide.mutate('withdraw')}>Withdraw</Button>}
            </div>
            {version.status === 'APPROVED' && <p className="text-sm text-emerald-700">Approved{version.approvedAt ? ` on ${formatDateTime(version.approvedAt)}` : ''}. The tender can be submitted at this estimate, and the client BOQ is printed from it.</p>}
            {version.status === 'SUBMITTED' && !info.data?.canDecide && <p className="text-xs text-muted">Approvers see this in their Approvals inbox.</p>}
          </div>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ client BOQ download */

function ClientBoqButton({ projectId, versions }: { projectId: string; versions: Version[] }) {
  const [open, setOpen] = useState(false);
  const approved = versions.find((v) => v.status === 'APPROVED');
  const [source, setSource] = useState('auto');
  const [priced, setPriced] = useState(true);
  const href = (format: 'xlsx' | 'pdf') => api.url(`/projects/${projectId}/estimate/client-boq`, { format, priced: priced ? 1 : 0, source });
  return (
    <>
      <Button variant="outline" className="whitespace-nowrap" icon={<FileDown className="h-4 w-4" />} onClick={() => setOpen(true)}>Client BOQ</Button>
      {open && (
        <Dialog open onOpenChange={setOpen} title="Client BOQ" description="On the company letterhead, section by section with totals. Priced rates include overheads, contingency and profit; the blank BOQ has quantities only.">
          <div className="space-y-3">
            <Field label="Estimate" htmlFor="cb-src">
              <Select id="cb-src" options={[{ value: 'auto', label: approved ? `Latest approved (v${approved.versionNo})` : 'Latest approved — none yet, so the current estimate' }, { value: 'current', label: 'Current estimate (draft)' }, ...versions.map((v) => ({ value: v.id, label: `v${v.versionNo}${v.label ? ` · ${v.label}` : ''} — ${VERSION_STATUS[v.status].toLowerCase()}` }))]} value={source} onChange={(e) => setSource(e.target.value)} />
            </Field>
            <Checkbox label="Priced (rates and amounts)" checked={priced} onChange={(e) => setPriced(e.target.checked)} />
            {!approved && source === 'auto' && <p className="text-xs text-amber-700">No approved estimate yet: the BOQ is marked as a draft.</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <a className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white hover:bg-brand-700" href={href('xlsx')}><FileDown className="h-4 w-4" />Excel</a>
              <a className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-white px-3.5 text-sm font-medium hover:bg-slate-50" href={href('pdf')}><FileDown className="h-4 w-4" />PDF</a>
            </div>
            <p className="text-xs text-muted">Rates are rounded to paise; amounts are quantity × rate, so the BOQ total can differ from the estimate by a few rupees. GST is excluded.</p>
          </div>
        </Dialog>
      )}
    </>
  );
}
