import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Calculator, Library, Link2, Plus, RefreshCw, Save, Search, Trash2, TriangleAlert } from 'lucide-react';
import { D, RATE_COMPONENTS, rateAnalysisTotals, type RateComponent } from '@toprock/shared';
import { api, ApiError } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Input, KpiCard, LoadingBlock, PermissionDenied, Select, Textarea, cx } from '../../components/ui';
import { DataTable, type Column } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { Page, PageHeader } from '../../components/layout/AppShell';

/* ------------------------------------------------------------------ shared types */

interface ApiLine {
  id: string;
  component: RateComponent;
  materialId: string | null;
  labourNormId: string | null;
  material: { id: string; code: string; name: string; unit: string } | null;
  labourNorm: { id: string; code: string; name: string; unit: string } | null;
  description: string;
  unit: string | null;
  coefficient: string;
  wastagePct: string;
  rateSource: 'AUTO' | 'MANUAL';
  rate: string;
  amount: string;
  rateUpdatedAt: string | null;
  currentRate: string | null;
  currentSource: string | null;
  currentReference: string | null;
  currentDate: string | null;
  stale: boolean;
}
interface CurrentRates {
  materials: Array<{ materialId: string; code: string; name: string; unit: string; rate: string | null; source: 'PO' | 'QUOTATION' | 'STANDARD' | null; reference: string | null; date: string | null; standardRate: string | null }>;
  labour: Array<{ id: string; code: string; name: string; unit: string; rate: string; basis: string }>;
}
interface Row {
  key: string;
  component: RateComponent;
  materialId: string | null;
  materialLabel: string | null;
  labourNormId: string | null;
  normLabel: string | null;
  description: string;
  unit: string;
  coefficient: string;
  wastage: string; // percent as typed
  rateSource: 'AUTO' | 'MANUAL';
  rate: string;
}

const COMPONENT_OPTIONS = (Object.entries(RATE_COMPONENTS) as Array<[RateComponent, string]>).map(([value, label]) => ({ value, label }));
const SOURCE_LABEL: Record<string, string> = { PO: 'Latest PO', QUOTATION: 'Latest quotation', STANDARD: 'Standard rate', LABOUR_NORM: 'Labour norm' };
let seq = 0;
const k = () => `r${++seq}`;
const num = (v: string) => v.replace(/[^\d.]/g, '');
const trim = (v: string | null | undefined) => (v === null || v === undefined ? '' : String(Number(v)));
const blank = (component: RateComponent = 'MATERIAL'): Row => ({ key: k(), component, materialId: null, materialLabel: null, labourNormId: null, normLabel: null, description: '', unit: '', coefficient: '', wastage: '', rateSource: 'MANUAL', rate: '' });
const fromApi = (l: ApiLine): Row => ({
  key: k(),
  component: l.component,
  materialId: l.materialId,
  materialLabel: l.material ? `${l.material.code} — ${l.material.name}` : null,
  labourNormId: l.labourNormId,
  normLabel: l.labourNorm ? `${l.labourNorm.name}` : null,
  description: l.description,
  unit: l.unit ?? '',
  coefficient: trim(l.coefficient),
  wastage: D(l.wastagePct).isZero() ? '' : D(l.wastagePct).times(100).toString(),
  rateSource: l.rateSource,
  rate: trim(l.rate),
});
const toPayload = (r: Row) => ({
  component: r.component,
  materialId: r.materialId,
  labourNormId: r.labourNormId,
  description: r.description.trim(),
  unit: r.unit.trim() || null,
  coefficient: r.coefficient || '0',
  wastagePct: r.wastage ? D(r.wastage).div(100).toDecimalPlaces(6).toString() : '0',
  rateSource: r.rateSource,
  rate: r.rate || null,
});
const isEmpty = (r: Row) => !r.description.trim() && !r.materialId && !r.labourNormId && !r.coefficient;

function useCurrentRates() {
  return useQuery({ queryKey: ['current-rates'], queryFn: () => api.get<CurrentRates>('/rate-library/current-rates'), staleTime: 60_000 });
}

/** Rate used for a row now: automatic rows show today's rate (what a save will use). */
function effectiveRate(r: Row, cur: CurrentRates | undefined): { rate: string | null; source: string | null; ref: string | null; date: string | null } {
  if (r.rateSource === 'AUTO') {
    if (r.materialId) {
      const m = cur?.materials.find((x) => x.materialId === r.materialId);
      return { rate: m?.rate ?? null, source: m?.source ?? null, ref: m?.reference ?? null, date: m?.date ?? null };
    }
    if (r.labourNormId) {
      const n = cur?.labour.find((x) => x.id === r.labourNormId);
      return { rate: n?.rate ?? null, source: n ? 'LABOUR_NORM' : null, ref: n?.basis ?? null, date: null };
    }
    return { rate: null, source: null, ref: null, date: null };
  }
  return { rate: r.rate || null, source: null, ref: null, date: null };
}

/* ------------------------------------------------------------------ lines editor (library + BOQ items) */

function LinesEditor({ rows, setRows, readOnly, errors, unit }: { rows: Row[]; setRows: (r: Row[]) => void; readOnly: boolean; errors: Record<string, string[]>; unit: string }) {
  const cur = useCurrentRates();
  const set = (key: string, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const eff = rows.map((r) => effectiveRate(r, cur.data));
  const priced = rows.flatMap((r, i) => (eff[i].rate && r.coefficient ? [{ component: r.component, coefficient: r.coefficient, wastagePct: r.wastage ? D(r.wastage).div(100).toString() : '0', rate: eff[i].rate! }] : []));
  const totals = rateAnalysisTotals(priced);
  const amountOf = (i: number) => {
    const r = rows[i];
    if (!eff[i].rate || !r.coefficient) return null;
    return D(r.coefficient).times(D(1).plus(r.wastage ? D(r.wastage).div(100) : 0)).times(D(eff[i].rate!)).toFixed(2);
  };
  return (
    <div>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[1080px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="w-6 py-2 pr-2">#</th>
              <th className="w-32 py-2 pr-2">Component</th>
              <th className="w-56 py-2 pr-2">Material / labour norm</th>
              <th className="py-2 pr-2">Description</th>
              <th className="w-16 py-2 pr-2">Unit</th>
              <th className="w-20 py-2 pr-2 text-right">Qty / {unit || 'unit'}</th>
              <th className="w-16 py-2 pr-2 text-right">Waste %</th>
              <th className="w-40 py-2 pr-2 text-right">Rate</th>
              <th className="w-24 py-2 pr-2 text-right">Amount</th>
              {!readOnly && <th className="w-8" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const err = errors[`lines.${i}`]?.[0];
              const e = eff[i];
              const amt = amountOf(i);
              return (
                <tr key={r.key} className={cx('border-b border-line/60 align-top', err && 'bg-amber-50')}>
                  <td className="py-2 pr-2 text-xs text-muted">{i + 1}</td>
                  <td className="py-1 pr-2">
                    <Select aria-label={`Component line ${i + 1}`} className="h-8 text-xs" options={COMPONENT_OPTIONS} value={r.component} disabled={readOnly} onChange={(ev) => set(r.key, { component: ev.target.value as RateComponent, ...(ev.target.value !== 'MATERIAL' ? { materialId: null, materialLabel: null } : {}), ...(ev.target.value !== 'LABOUR' ? { labourNormId: null, normLabel: null } : {}) })} />
                  </td>
                  <td className="py-1 pr-2">
                    {r.component === 'MATERIAL' ? (
                      <RefSelect source="materials" value={r.materialId} initialLabel={r.materialLabel} disabled={readOnly} placeholder="Material…" onChange={(v, o) => set(r.key, { materialId: v, materialLabel: o?.label ?? null, ...(v ? { rateSource: 'AUTO' as const, description: r.description || (o?.label.split(' — ')[1] ?? ''), unit: o?.extra?.unit ?? r.unit } : { rateSource: 'MANUAL' as const }) })} />
                    ) : r.component === 'LABOUR' ? (
                      <RefSelect source="labourNorms" value={r.labourNormId} initialLabel={r.normLabel} disabled={readOnly} placeholder="Labour norm…" onChange={(v, o) => set(r.key, { labourNormId: v, normLabel: o?.label ?? null, ...(v ? { rateSource: 'AUTO' as const, description: r.description || (o?.label.split(' — ')[0] ?? ''), unit: o?.extra?.unit ?? r.unit, coefficient: r.coefficient || '1' } : { rateSource: 'MANUAL' as const }) })} />
                    ) : (
                      <span className="block py-2 text-xs text-muted">—</span>
                    )}
                  </td>
                  <td className="py-1 pr-2">
                    <Input aria-label={`Description line ${i + 1}`} className="h-8 px-2" value={r.description} disabled={readOnly} onChange={(ev) => set(r.key, { description: ev.target.value })} />
                    {err && <p className="mt-0.5 text-xs text-amber-700">{err}</p>}
                  </td>
                  <td className="py-1 pr-2"><Input aria-label={`Unit line ${i + 1}`} className="h-8 px-2" value={r.unit} disabled={readOnly} onChange={(ev) => set(r.key, { unit: ev.target.value })} /></td>
                  <td className="py-1 pr-2"><Input aria-label={`Quantity per unit line ${i + 1}`} inputMode="decimal" className="h-8 px-2 text-right tabular-nums" value={r.coefficient} disabled={readOnly} onChange={(ev) => set(r.key, { coefficient: num(ev.target.value) })} /></td>
                  <td className="py-1 pr-2"><Input aria-label={`Wastage percent line ${i + 1}`} inputMode="decimal" className="h-8 px-2 text-right tabular-nums" value={r.wastage} disabled={readOnly} placeholder="0" onChange={(ev) => set(r.key, { wastage: num(ev.target.value) })} /></td>
                  <td className="py-1 pr-2 text-right">
                    {r.rateSource === 'AUTO' ? (
                      <div className="py-1">
                        <span className="font-medium tabular-nums">{e.rate ? formatMoney(e.rate) : '—'}</span>
                        <span className="block text-[11px] text-muted" title={e.ref ?? undefined}>{e.source ? `${SOURCE_LABEL[e.source]}${e.ref && e.source !== 'LABOUR_NORM' && e.source !== 'STANDARD' ? ` · ${e.ref}` : ''}${e.date ? ` · ${formatDate(e.date)}` : ''}` : 'No rate yet'}</span>
                        {!readOnly && <button type="button" className="text-[11px] text-brand-700 underline" onClick={() => set(r.key, { rateSource: 'MANUAL', rate: e.rate ? trim(e.rate) : '' })}>Type a rate</button>}
                      </div>
                    ) : (
                      <div>
                        <Input aria-label={`Rate line ${i + 1}`} inputMode="decimal" className="h-8 px-2 text-right tabular-nums" value={r.rate} disabled={readOnly} onChange={(ev) => set(r.key, { rate: num(ev.target.value) })} />
                        {!readOnly && (r.materialId || r.labourNormId) && <button type="button" className="text-[11px] text-brand-700 underline" onClick={() => set(r.key, { rateSource: 'AUTO' })}>Use current rate</button>}
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-2 text-right font-medium tabular-nums">{amt ? formatMoney(amt) : '—'}</td>
                  {!readOnly && (
                    <td className="py-1"><Button size="sm" variant="ghost" className="text-red-600" aria-label={`Remove line ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></Button></td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="py-6 text-center text-sm text-muted">No lines yet.</p>}
      {!readOnly && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setRows([...rows, blank('MATERIAL')])}>Material</Button>
          <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setRows([...rows, { ...blank('LABOUR'), coefficient: '1' }])}>Labour</Button>
          <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setRows([...rows, { ...blank('EQUIPMENT'), coefficient: '1' }])}>Equipment</Button>
          <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setRows([...rows, { ...blank('OTHER'), coefficient: '1' }])}>Other</Button>
        </div>
      )}
      <div className="mt-4 grid gap-3 rounded-lg border border-line bg-slate-50 p-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
        {(Object.keys(RATE_COMPONENTS) as RateComponent[]).map((c) => (
          <div key={c}><p className="text-xs text-muted">{RATE_COMPONENTS[c]}</p><p className="font-semibold tabular-nums">{formatMoney(totals.byComponent[c] ?? '0')}</p></div>
        ))}
        <div><p className="text-xs text-muted">Rate per {unit || 'unit'}</p><p className="text-base font-bold tabular-nums text-brand-700">{formatMoney(totals.total)}</p></div>
      </div>
      <p className="mt-2 text-xs text-muted">Direct cost only. Overheads, profit and contingency are added on the estimate. Automatic rates follow the latest approved PO, a newer quotation, or the material’s standard rate; labour follows the norm and the organisation’s day rates.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ BOQ item rate analysis (project) */

interface ItemRow {
  id: string;
  itemCode: string;
  description: string;
  section: string | null;
  unit: string;
  contractQty: string;
  unitRate: string;
  analysedRate: string | null;
  rateFromAnalysis: boolean;
  rateTemplate: { id: string; code: string; name: string } | null;
  updatedAt: string;
  lineCount: number;
  stale: boolean;
  difference: string | null;
}
interface ListData {
  items: ItemRow[];
  summary: { items: number; analysed: number; linked: number; stale: number; fromLibrary: number };
  linkAllowed: boolean;
  projectStatus: string;
  canManage: boolean;
}
interface ItemDetail {
  item: ItemRow;
  lines: ApiLine[];
  totals: { total: string; byComponent: Record<string, string> };
}

export function RateAnalysisPage() {
  const projectId = useProjectId();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get('item');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('ALL');
  const list = useQuery({ queryKey: ['p', 'rate-analysis', projectId], queryFn: () => api.get<ListData>(`/projects/${projectId}/rate-analysis`), enabled: !!projectId && can('boq.view') });
  const refresh = useMutation({
    mutationFn: () => api.post<{ lines: unknown[]; boqItems: number }>(`/projects/${projectId}/rate-analysis/refresh`),
    onSuccess: (r) => {
      toast.success(r.lines.length ? `${r.lines.length} line(s) re-priced in ${r.boqItems} BOQ item(s)` : 'All rates are already current');
      void qc.invalidateQueries({ queryKey: ['p', 'rate-analysis'] });
      void qc.invalidateQueries({ queryKey: ['p', 'rate-item'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const items = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (list.data?.items ?? []).filter((i) => {
      if (s && !`${i.itemCode} ${i.description} ${i.section ?? ''}`.toLowerCase().includes(s)) return false;
      if (show === 'ANALYSED') return i.lineCount > 0;
      if (show === 'NOT_ANALYSED') return i.lineCount === 0;
      if (show === 'STALE') return i.stale;
      if (show === 'DIFFERS') return i.difference !== null && !D(i.difference).isZero();
      return true;
    });
  }, [list.data, search, show]);
  useEffect(() => {
    if (list.data?.items.length && (!selected || !list.data.items.some((i) => i.id === selected))) setParams({ item: list.data.items[0].id }, { replace: true });
  }, [selected, list.data, setParams]);
  if (!can('boq.view')) return <PermissionDenied />;
  const d = list.data;
  return (
    <div>
      <PageHeader
        title="Rate analysis"
        subtitle="Material, labour, equipment and other cost per unit of each BOQ item. Take it from the rate library or write it here; linked items take their BOQ rate from it."
        actions={d?.canManage && d.linkAllowed && <Button variant="outline" className="shrink-0 whitespace-nowrap" icon={<RefreshCw className="h-4 w-4" />} loading={refresh.isPending} onClick={() => refresh.mutate()}>Refresh rates</Button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Items analysed" value={d ? `${d.summary.analysed} / ${d.summary.items}` : '—'} icon={<Calculator className="h-5 w-5" />} sub={d ? `${d.summary.fromLibrary} from the rate library` : undefined} />
        <KpiCard label="BOQ rate follows analysis" value={d?.summary.linked ?? '—'} icon={<Link2 className="h-5 w-5" />} sub={d ? (d.linkAllowed ? 'Updated with material / labour rates' : 'Live project: contract rates stay') : undefined} />
        <KpiCard label="Rates out of date" value={d?.summary.stale ?? '—'} tone={d?.summary.stale ? 'warning' : 'success'} icon={<TriangleAlert className="h-5 w-5" />} sub="Material or labour rate changed since" />
        <KpiCard label="Not analysed" value={d ? d.summary.items - d.summary.analysed : '—'} tone="neutral" sub="BOQ items without analysis" />
      </div>
      {list.isLoading || !d ? (
        <LoadingBlock rows={8} />
      ) : !d.items.length ? (
        <EmptyState title="No BOQ items yet" description="Add or import the BOQ first." />
      ) : (
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(260px,1fr)_3.4fr] [&>*]:min-w-0">
          <Card bodyClassName="p-0">
            <div className="space-y-2 border-b border-line p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <Input aria-label="Search BOQ items" className="pl-9" placeholder="Search item, description" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <Select aria-label="Show" options={[{ value: 'ALL', label: 'All BOQ items' }, { value: 'ANALYSED', label: 'Analysed' }, { value: 'NOT_ANALYSED', label: 'Not analysed' }, { value: 'STALE', label: 'Rates out of date' }, { value: 'DIFFERS', label: 'BOQ rate ≠ analysis' }]} value={show} onChange={(e) => setShow(e.target.value)} />
            </div>
            <ul className="grid max-h-72 overflow-y-auto sm:grid-cols-2 2xl:block 2xl:max-h-[70vh] 2xl:divide-y 2xl:divide-line">
              {items.map((i) => (
                <li key={i.id} className="border-b border-line 2xl:border-0">
                  <button type="button" onClick={() => setParams({ item: i.id })} className={cx('w-full px-3 py-2.5 text-left text-sm hover:bg-slate-50', selected === i.id && 'bg-brand-50 ring-1 ring-inset ring-brand-200')}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium text-brand-700">{i.itemCode}</span>
                      <span className="flex items-center gap-1">
                        {i.rateFromAnalysis && <Link2 className="h-3.5 w-3.5 text-emerald-600" aria-label="BOQ rate follows analysis" />}
                        {i.stale && <Badge tone="warning">Rates changed</Badge>}
                        {i.analysedRate ? <Badge tone={i.difference && !D(i.difference).isZero() ? 'warning' : 'success'}>{formatMoney(i.analysedRate)}</Badge> : <Badge>No analysis</Badge>}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{i.description}</span>
                  </button>
                </li>
              ))}
              {!items.length && <li className="p-4 text-sm text-muted">No BOQ items match.</li>}
            </ul>
          </Card>
          {selected && d.items.some((i) => i.id === selected) ? <ItemEditor key={selected} projectId={projectId} boqItemId={selected} canManage={d.canManage} linkAllowed={d.linkAllowed} /> : <Card><EmptyState title="Choose a BOQ item" /></Card>}
        </div>
      )}
    </div>
  );
}

function ItemEditor({ projectId, boqItemId, canManage, linkAllowed }: { projectId: string; boqItemId: string; canManage: boolean; linkAllowed: boolean }) {
  const q = useQuery({ queryKey: ['p', 'rate-item', projectId, boqItemId], queryFn: () => api.get<ItemDetail>(`/projects/${projectId}/rate-analysis/${boqItemId}`) });
  if (q.isLoading || !q.data) return <Card><LoadingBlock rows={6} /></Card>;
  return <ItemForm key={`${q.data.item.updatedAt}-${q.data.lines.map((l) => l.rate).join()}`} data={q.data} projectId={projectId} canManage={canManage} linkAllowed={linkAllowed} />;
}

function ItemForm({ data, projectId, canManage, linkAllowed }: { data: ItemDetail; projectId: string; canManage: boolean; linkAllowed: boolean }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const item = data.item;
  const [rows, setRows] = useState<Row[]>(() => (data.lines.length ? data.lines.map(fromApi) : canManage ? [blank('MATERIAL')] : []));
  const [linked, setLinked] = useState(item.rateFromAnalysis);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [applying, setApplying] = useState(false);
  const [saving, setSaving] = useState(false);
  const stale = data.lines.filter((l) => l.stale);
  const done = (r: ItemDetail, msg: string) => {
    toast.success(msg);
    setErrors({});
    qc.setQueryData(['p', 'rate-item', projectId, item.id], r);
    void qc.invalidateQueries({ queryKey: ['p', 'rate-analysis', projectId] });
  };
  const save = useMutation({
    mutationFn: () => api.put<ItemDetail>(`/projects/${projectId}/rate-analysis/${item.id}`, { expectedUpdatedAt: item.updatedAt, rateFromAnalysis: linked, lines: rows.filter((r) => !isEmpty(r)).map(toPayload) }),
    onSuccess: (r) => done(r, `${r.item.itemCode}: ${formatMoney(r.totals.total)} per ${r.item.unit}${r.item.rateFromAnalysis && linkAllowed ? ' — BOQ rate updated' : ''}`),
    onError: (e: Error) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(e.message);
    },
  });
  const diff = item.analysedRate ? D(item.unitRate).minus(D(item.analysedRate)) : null;
  return (
    <Card
      title={<span>{item.itemCode} · <span className="font-normal">{item.description}</span></span>}
      subtitle={`Per ${item.unit} · BOQ qty ${Number(item.contractQty).toLocaleString('en-IN')}${item.rateTemplate ? ` · from library ${item.rateTemplate.code}` : ''}`}
      actions={
        canManage && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" icon={<BookOpen className="h-4 w-4" />} onClick={() => setApplying(true)}>From library</Button>
            {can('boq.manage') && data.lines.length > 0 && <Button size="sm" variant="outline" icon={<Library className="h-4 w-4" />} onClick={() => setSaving(true)}>Save to library</Button>}
          </div>
        )
      }
    >
      {stale.length > 0 && (
        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <TriangleAlert className="mr-1 inline h-4 w-4" />
          {stale.length} automatic rate(s) changed since this was saved ({stale.map((l) => `${l.description}: ${formatMoney(l.rate)} → ${formatMoney(l.currentRate!)}`).join('; ')}). {canManage && linkAllowed ? 'Save the sheet or use “Refresh rates” to apply.' : ''}
        </p>
      )}
      <LinesEditor rows={rows} setRows={setRows} readOnly={!canManage} errors={errors} unit={item.unit} />
      <div className="mt-3 grid gap-3 rounded-lg border border-line p-3 text-sm sm:grid-cols-3">
        <div><p className="text-xs text-muted">Saved analysed rate</p><p className="font-semibold tabular-nums">{item.analysedRate ? formatMoney(item.analysedRate) : '—'}</p></div>
        <div><p className="text-xs text-muted">BOQ unit rate</p><p className="font-semibold tabular-nums">{formatMoney(item.unitRate)}</p></div>
        <div><p className="text-xs text-muted">BOQ rate − analysis</p><p className={cx('font-semibold tabular-nums', diff && !diff.isZero() && 'text-amber-700')}>{diff ? formatMoney(diff.toString()) : '—'}</p></div>
      </div>
      {canManage && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {linkAllowed ? <Checkbox label="BOQ unit rate follows this analysis" checked={linked} onChange={(e) => setLinked(e.target.checked)} /> : <p className="text-xs text-muted">Live project: the BOQ rate is the contract rate; the analysis is for reference and cost checks.</p>}
          <Button icon={<Save className="h-4 w-4" />} loading={save.isPending} onClick={() => save.mutate()}>Save analysis</Button>
        </div>
      )}
      {applying && <ApplyTemplateDialog projectId={projectId} item={item} linkAllowed={linkAllowed} onClose={() => setApplying(false)} onDone={(r) => done(r, `${r.item.itemCode} priced from the library: ${formatMoney(r.totals.total)}`)} />}
      {saving && <SaveToLibraryDialog projectId={projectId} item={item} onClose={() => setSaving(false)} />}
    </Card>
  );
}

interface TemplateRow {
  id: string;
  code: string;
  name: string;
  unit: string;
  category: string | null;
  rate: string;
  isActive: boolean;
  lineCount: number;
  usedIn: number;
  byComponent: Record<string, string>;
  updatedAt: string;
}

function ApplyTemplateDialog({ projectId, item, linkAllowed, onClose, onDone }: { projectId: string; item: ItemRow; linkAllowed: boolean; onClose: () => void; onDone: (r: ItemDetail) => void }) {
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [link, setLink] = useState(linkAllowed);
  const lib = useQuery({ queryKey: ['rate-library', q], queryFn: () => api.get<{ items: TemplateRow[] }>('/rate-library', { q: q || undefined }) });
  const apply = useMutation({
    mutationFn: () => api.post<ItemDetail>(`/projects/${projectId}/rate-analysis/${item.id}/apply-template`, { templateId: pick, rateFromAnalysis: linkAllowed ? link : undefined }),
    onSuccess: (r) => {
      onDone(r);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const chosen = lib.data?.items.find((t) => t.id === pick);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Price ${item.itemCode} from the rate library`}
      description="The library lines are copied into this item and priced at today’s rates. The item’s current lines are replaced."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!pick} loading={apply.isPending} onClick={() => apply.mutate()}>Apply</Button>
        </>
      }
    >
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input aria-label="Search the library" className="pl-9" placeholder="PCC, plaster, brick…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {(lib.data?.items ?? []).map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => setPick(t.id)} className={cx('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50', pick === t.id && 'bg-brand-50')}>
              <span><span className="font-medium">{t.code}</span> · {t.name}<span className="block text-xs text-muted">{t.category ?? '—'} · {t.lineCount} line(s)</span></span>
              <span className="whitespace-nowrap font-medium tabular-nums">{formatMoney(t.rate)} / {t.unit}</span>
            </button>
          </li>
        ))}
        {lib.data && !lib.data.items.length && <li className="p-4 text-sm text-muted">No library rates match. Add them under Rate Library.</li>}
      </ul>
      {chosen && chosen.unit.toLowerCase() !== item.unit.toLowerCase() && <p className="mt-2 text-sm text-amber-700">Library unit is {chosen.unit}, this BOQ item is in {item.unit}: check the quantities per unit after applying.</p>}
      {linkAllowed && <div className="mt-3"><Checkbox label="BOQ unit rate follows the analysis" checked={link} onChange={(e) => setLink(e.target.checked)} /></div>}
    </Dialog>
  );
}

function SaveToLibraryDialog({ projectId, item, onClose }: { projectId: string; item: ItemRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState(item.description.slice(0, 120));
  const [category, setCategory] = useState(item.section ?? '');
  const save = useMutation({
    mutationFn: () => api.post<{ code: string }>(`/projects/${projectId}/rate-analysis/${item.id}/save-to-library`, { code, name, category: category || null }),
    onSuccess: (t) => {
      toast.success(`Saved to the library as ${t.code}`);
      void qc.invalidateQueries({ queryKey: ['rate-library'] });
      void qc.invalidateQueries({ queryKey: ['p', 'rate-item'] });
      void qc.invalidateQueries({ queryKey: ['p', 'rate-analysis'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Save ${item.itemCode} to the rate library`} description="Its lines (saved version) become a standard rate any project can use." footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!code.trim() || name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate()}>Save to library</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Rate code" htmlFor="sl-code" required help="Short and unique, e.g. PCC-148"><Input id="sl-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={30} /></Field>
        <Field label="Category" htmlFor="sl-cat"><Input id="sl-cat" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Concrete" /></Field>
        <Field label="Name" htmlFor="sl-name" required className="sm:col-span-2"><Input id="sl-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ rate library (organisation) */

export function RateLibraryList() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const lib = useQuery({ queryKey: ['rate-library', q, all], queryFn: () => api.get<{ items: TemplateRow[]; canManage: boolean }>('/rate-library', { q: q || undefined, active: all ? 'all' : undefined }), enabled: can('boq.view') });
  if (!can('boq.view')) return <PermissionDenied />;
  const columns: Column<TemplateRow>[] = [
    { key: 'code', header: 'Code', cell: (t) => <span className="font-medium text-brand-700">{t.code}</span> },
    { key: 'name', header: 'Rate', cell: (t) => <span>{t.name}{!t.isActive && <Badge className="ml-1">Inactive</Badge>}<span className="block text-xs text-muted">{t.category ?? '—'}</span></span> },
    { key: 'unit', header: 'Unit', cell: (t) => t.unit },
    { key: 'mat', header: 'Material', align: 'right', cell: (t) => formatMoney(t.byComponent.MATERIAL ?? '0'), hideOnMobile: true },
    { key: 'lab', header: 'Labour', align: 'right', cell: (t) => formatMoney(t.byComponent.LABOUR ?? '0'), hideOnMobile: true },
    { key: 'oth', header: 'Equip. / other', align: 'right', cell: (t) => formatMoney(D(t.byComponent.EQUIPMENT ?? 0).plus(t.byComponent.SUBCONTRACT ?? 0).plus(t.byComponent.OTHER ?? 0).toString()), hideOnMobile: true },
    { key: 'rate', header: 'Rate / unit', align: 'right', cell: (t) => <span className="font-semibold">{formatMoney(t.rate)}</span> },
    { key: 'used', header: 'Used in', align: 'right', cell: (t) => `${t.usedIn} item(s)`, hideOnMobile: true },
  ];
  return (
    <div>
      <PageHeader title="Rate library" subtitle="Standard rate analyses written once and used in every project’s BOQ. Automatic lines follow the latest material and labour rates." actions={lib.data?.canManage && <Button className="shrink-0 whitespace-nowrap" icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/rate-library/new')}>New rate</Button>} />
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input aria-label="Search rates" className="pl-9" placeholder="Search code, name, category" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Checkbox label="Show inactive" checked={all} onChange={(e) => setAll(e.target.checked)} />
        </div>
        <DataTable columns={columns} rows={lib.data?.items} rowKey={(t) => t.id} loading={lib.isLoading} error={lib.error} onRowClick={(t) => navigate(`/rate-library/${t.id}`)} empty={{ title: 'The library is empty', description: lib.data?.canManage ? 'Add standard rates such as “PCC 1:4:8 per cum”, or save a BOQ item’s analysis to the library.' : undefined }} />
      </Card>
    </div>
  );
}

interface TemplateDetail extends TemplateRow {
  specification: string | null;
  notes: string | null;
  lines: ApiLine[];
  totals: { total: string; byComponent: Record<string, string> };
  boqItems: Array<{ id: string; itemCode: string; project: { id: string; code: string; name: string; status: string } }>;
  canManage: boolean;
}

export function RateTemplatePage() {
  const { id = 'new' } = useParams();
  const { can } = useAuth();
  const isNew = id === 'new';
  const q = useQuery({ queryKey: ['rate-template', id], queryFn: () => api.get<TemplateDetail>(`/rate-library/${id}`), enabled: !isNew && can('boq.view') });
  if (!can('boq.view')) return <Page><PermissionDenied /></Page>;
  if (!isNew && (q.isLoading || !q.data)) return <Page><LoadingBlock rows={8} /></Page>;
  return <Page><TemplateForm key={q.data?.updatedAt ?? 'new'} t={q.data ?? null} canManage={isNew ? can('boq.manage') : !!q.data?.canManage} /></Page>;
}

function TemplateForm({ t, canManage }: { t: TemplateDetail | null; canManage: boolean }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [head, setHead] = useState({ code: t?.code ?? '', name: t?.name ?? '', unit: t?.unit ?? 'Cum', category: t?.category ?? '', specification: t?.specification ?? '', notes: t?.notes ?? '', isActive: t?.isActive ?? true });
  const [rows, setRows] = useState<Row[]>(() => (t?.lines.length ? t.lines.map(fromApi) : [blank('MATERIAL')]));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const save = useMutation({
    mutationFn: () => {
      const body = { ...head, category: head.category || null, specification: head.specification || null, notes: head.notes || null, lines: rows.filter((r) => !isEmpty(r)).map(toPayload), expectedUpdatedAt: t?.updatedAt };
      return t ? api.put<TemplateDetail>(`/rate-library/${t.id}`, body) : api.post<TemplateDetail>('/rate-library', body);
    },
    onSuccess: (r) => {
      toast.success(`${r.code}: ${formatMoney(r.totals.total)} per ${r.unit}`);
      setErrors({});
      void qc.invalidateQueries({ queryKey: ['rate-library'] });
      qc.setQueryData(['rate-template', r.id], r);
      if (!t) navigate(`/rate-library/${r.id}`, { replace: true });
    },
    onError: (e: Error) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(e.message);
    },
  });
  const ro = !canManage;
  return (
    <div>
      <PageHeader breadcrumbs={[{ label: 'Rate library', to: '/rate-library' }, { label: t?.code ?? 'New rate' }]} title={t ? `${t.code} · ${t.name}` : 'New library rate'} subtitle={t ? `${formatMoney(t.rate)} per ${t.unit} · updated ${formatDateTime(t.updatedAt)}` : 'A standard rate analysis per unit of work.'} actions={canManage && <Button icon={<Save className="h-4 w-4" />} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>} />
      <div className="space-y-4">
        <Card>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Code" htmlFor="rt-code" required error={errors.code?.[0]}><Input id="rt-code" value={head.code} disabled={ro} maxLength={30} onChange={(e) => setHead({ ...head, code: e.target.value.toUpperCase() })} placeholder="PCC-148" /></Field>
            <Field label="Name" htmlFor="rt-name" required className="sm:col-span-2" error={errors.name?.[0]}><Input id="rt-name" value={head.name} disabled={ro} onChange={(e) => setHead({ ...head, name: e.target.value })} placeholder="PCC 1:4:8 with 40 mm aggregate" /></Field>
            <Field label="Unit" htmlFor="rt-unit" required><Input id="rt-unit" value={head.unit} disabled={ro} onChange={(e) => setHead({ ...head, unit: e.target.value })} /></Field>
            <Field label="Category" htmlFor="rt-cat"><Input id="rt-cat" value={head.category} disabled={ro} onChange={(e) => setHead({ ...head, category: e.target.value })} placeholder="Concrete" /></Field>
            <Field label="Specification" htmlFor="rt-spec" className="sm:col-span-3"><Textarea id="rt-spec" rows={1} value={head.specification} disabled={ro} onChange={(e) => setHead({ ...head, specification: e.target.value })} /></Field>
            {t && <div className="sm:col-span-4"><Checkbox label="Active (offered when pricing BOQ items)" checked={head.isActive} disabled={ro} onChange={(e) => setHead({ ...head, isActive: e.target.checked })} /></div>}
          </div>
        </Card>
        <Card title="Rate analysis" subtitle={`Quantities per 1 ${head.unit || 'unit'}`}>
          <LinesEditor rows={rows} setRows={setRows} readOnly={ro} errors={errors} unit={head.unit} />
        </Card>
        {t && t.boqItems.length > 0 && (
          <Card title="Used in BOQ items" subtitle="These items were priced from this rate. Later changes here do not change them; apply the rate again to update an item.">
            <ul className="flex flex-wrap gap-2 text-sm">{t.boqItems.map((b) => <li key={b.id}><Badge>{b.project.code} / {b.itemCode}</Badge></li>)}</ul>
          </Card>
        )}
      </div>
    </div>
  );
}

export function CurrentRatesPage() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const r = useQuery({ queryKey: ['current-rates', q], queryFn: () => api.get<CurrentRates>('/rate-library/current-rates', { q: q || undefined }), enabled: can('boq.view') });
  if (!can('boq.view')) return <PermissionDenied />;
  type M = CurrentRates['materials'][number];
  type L = CurrentRates['labour'][number];
  const mCols: Column<M>[] = [
    { key: 'code', header: 'Material', cell: (m) => <span><span className="font-medium">{m.code}</span> · {m.name}</span> },
    { key: 'unit', header: 'Unit', cell: (m) => m.unit },
    { key: 'rate', header: 'Current rate', align: 'right', cell: (m) => (m.rate ? <span className="font-semibold">{formatMoney(m.rate)}</span> : <span className="text-muted">No rate</span>) },
    { key: 'src', header: 'From', cell: (m) => (m.source ? <span>{SOURCE_LABEL[m.source]}<span className="block text-xs text-muted">{m.reference}{m.date ? ` · ${formatDate(m.date)}` : ''}</span></span> : '—') },
    { key: 'std', header: 'Standard rate', align: 'right', cell: (m) => (m.standardRate ? formatMoney(m.standardRate) : '—'), hideOnMobile: true },
  ];
  const lCols: Column<L>[] = [
    { key: 'name', header: 'Labour norm', cell: (n) => <span><span className="font-medium">{n.name}</span><span className="block text-xs text-muted">{n.basis}</span></span> },
    { key: 'unit', header: 'Unit', cell: (n) => n.unit },
    { key: 'rate', header: 'Labour / unit', align: 'right', cell: (n) => <span className="font-semibold">{formatMoney(n.rate)}</span> },
  ];
  return (
    <div>
      <PageHeader title="Current rates" subtitle="What automatic rate-analysis lines use today: the latest approved PO (net of discount), a quotation from a newer RFQ (lowest accepted), else the material’s standard rate. Labour = crew day cost ÷ output per day." />
      <div className="relative mb-3 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input aria-label="Search rates" className="pl-9" placeholder="Search material or labour" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="space-y-4">
        <Card title="Materials"><DataTable columns={mCols} rows={r.data?.materials} rowKey={(m) => m.materialId} loading={r.isLoading} error={r.error} dense /></Card>
        <Card title="Labour (from productivity norms)"><DataTable columns={lCols} rows={r.data?.labour} rowKey={(n) => n.id} loading={r.isLoading} error={r.error} dense empty={{ title: 'No labour norms yet', description: 'Add them under Manpower → Labour norms.' }} /></Card>
      </div>
    </div>
  );
}

export function RateChangesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const r = useQuery({ queryKey: ['rate-changes'], queryFn: () => api.get<Array<{ id: string; summary: string; createdAt: string; after: { lines?: Array<{ where: string; description: string; from: string; to: string }> } | null }>>('/rate-library/changes'), enabled: can('boq.view') });
  const refresh = useMutation({
    mutationFn: () => api.post<{ lines: unknown[] }>('/rate-library/refresh'),
    onSuccess: (x) => {
      toast.success(x.lines.length ? `${x.lines.length} line(s) re-priced` : 'All rates are already current');
      void qc.invalidateQueries({ queryKey: ['rate-changes'] });
      void qc.invalidateQueries({ queryKey: ['rate-library'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!can('boq.view')) return <PermissionDenied />;
  return (
    <div>
      <PageHeader title="Rate changes" subtitle="Every automatic re-pricing: after a PO is approved, a quotation is recorded, a standard rate, labour norm or day rate changes, and the daily check. Live projects keep their contract rates." actions={can('boq.manage') && <Button variant="outline" className="shrink-0 whitespace-nowrap" icon={<RefreshCw className="h-4 w-4" />} loading={refresh.isPending} onClick={() => refresh.mutate()}>Refresh all now</Button>} />
      {r.isLoading ? <LoadingBlock rows={5} /> : !r.data?.length ? <EmptyState title="No rate changes yet" /> : (
        <div className="space-y-3">
          {r.data.map((e) => (
            <Card key={e.id}>
              <p className="text-sm font-medium">{e.summary.split('. ')[0]}</p>
              <p className="mb-2 text-xs text-muted">{formatDateTime(e.createdAt)}</p>
              <ul className="space-y-0.5 text-xs">
                {(e.after?.lines ?? []).slice(0, 12).map((l, i) => <li key={i}><span className="text-muted">{l.where}</span> · {l.description}: {formatMoney(l.from)} → <strong>{formatMoney(l.to)}</strong></li>)}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
