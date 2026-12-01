import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import * as RPopover from '@radix-ui/react-popover';
import { toast } from 'sonner';
import { Ban, Copy, Download, Pencil, Plus, Rows3, Search, Send, Settings2, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { RESOURCES, humanize, lowerLabel, type FieldDef, type ResourceDef, ATTACHABLE_MODELS } from '@toprock/shared';
import { api, type Paged } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatMoneyShort, formatQty, todayIso } from '../../lib/format';
import { Badge, Button, Card, ConfirmDialog, DescriptionList, ErrorState, Input, LoadingBlock, Pagination, PermissionDenied, Select, StatusBadge, TabPanel, Tabs, cx } from '../../components/ui';
import { DataTable, downloadCsv, type Column } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { ResourceForm } from '../../components/forms/ResourceForm';
import { ApprovalTimeline, AttachmentsPanel, AuditTimeline, CommentsPanel, LinkedEvidence, PendingApprovalBar } from '../../components/record/Panels';
import { Page, PageHeader } from '../../components/layout/AppShell';
import { EXTENSIONS } from './extensions';
import { RecordPeek } from './RecordPeek';
import { enqueue, isOffline } from '../../lib/outbox';
import { isoToDmy } from '../../components/ui';

/** Records that can be created offline (site forms); they are sent from the outbox when the connection returns. */
const OFFLINE_RESOURCES = new Set(['siteDiaries', 'manpowerReports', 'mrs', 'progressEntries', 'measurements', 'safetyIncidents', 'toolboxTalks', 'inspections', 'equipmentLogs', 'expenses']);

export type Rec = Record<string, unknown> & { id: string; _labels?: Record<string, string | null>; _permissions?: { canEdit: boolean; canSubmit: boolean; canDelete: boolean; canCancel: boolean } };

export function resourcePath(def: ResourceDef, projectId: string, id?: string) {
  const base = def.projectScoped ? `/projects/${projectId}/r/${def.key}` : `/org/r/${def.key}`;
  return id ? `${base}/${id}` : base;
}

/** Lower-cases a label for use mid-sentence, keeping acronyms such as ITP, NCR or RFI. */

/** `list` mode is for table cells: whole-rupee money and quiet statuses. */
export function renderValue(f: FieldDef, rec: Rec, currency = 'INR', mode?: 'list'): ReactNode {
  const v = rec[f.name];
  if (v === null || v === undefined || v === '') return <span className="text-slate-500">—</span>;
  switch (f.type) {
    case 'money':
      return mode === 'list' ? <span className="tabular-nums" title={formatMoney(String(v), currency)}>{formatMoneyShort(String(v), currency)}</span> : <span className="tabular-nums">{formatMoney(String(v), currency)}</span>;
    case 'decimal':
      return <span className="tabular-nums">{formatQty(String(v), 3)}</span>;
    case 'percent':
      return <span className="tabular-nums">{(Number(v) * 100).toFixed(2)}%</span>;
    case 'int':
      return <span className="tabular-nums">{String(v)}</span>;
    case 'date':
    case 'datetime': {
      if (mode !== 'list') return formatDate(String(v));
      const day = String(v).slice(0, 10);
      if (f.name === 'dueDate' && day < todayIso() && !['PAID', 'CANCELLED', 'CLOSED', 'REJECTED'].includes(String(rec.status)) && rec.paymentStatus !== 'PAID') {
        const days = Math.round((new Date(todayIso()).getTime() - new Date(day).getTime()) / 86_400_000);
        return <span className="font-semibold text-red-600" title={`Due ${formatDate(String(v))}`}>Overdue {days}d</span>;
      }
      // This year's dates read as "22 Nov"; older ones keep the year.
      return <span title={formatDate(String(v))}>{day.slice(0, 4) === todayIso().slice(0, 4) ? formatDate(String(v), { day: '2-digit', month: 'short' }) : formatDate(String(v))}</span>;
    }
    case 'boolean':
      return v ? 'Yes' : 'No';
    case 'ref': {
      const label = rec._labels?.[f.name];
      if (!label) return <span className="text-slate-500">{String(v).slice(0, 8)}…</span>;
      // In tables a cost code reads as its code ("01-100"); the name is in the cell tooltip.
      return mode === 'list' && f.ref === 'costCodes' ? label.split(' — ')[0] : label;
    }
    case 'tags':
      return (
        <span className="flex flex-wrap gap-1">
          {(v as string[]).map((t) => (
            <Badge key={t}>{f.options ? humanize(t) : t}</Badge>
          ))}
        </span>
      );
    case 'select':
    case 'text':
      if (['status', 'result', 'priority', 'severity', 'paymentStatus'].includes(f.name)) return <StatusBadge status={String(v)} quiet={mode === 'list'} />;
      return f.type === 'select' ? humanize(String(v)) : String(v);
    default:
      return String(v);
  }
}

function useListState(def: ResourceDef) {
  const [params, setParams] = useSearchParams();
  const state = {
    page: Number(params.get('page') ?? 1),
    sort: params.get('sort') ?? def.defaultSort?.field ?? 'createdAt',
    dir: (params.get('dir') as 'asc' | 'desc') ?? def.defaultSort?.dir ?? 'desc',
    q: params.get('q') ?? '',
    filters: Object.fromEntries(def.fields.filter((f) => f.filter || f.name === 'status').map((f) => [f.name, params.get(f.name) ?? ''])),
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    pageSize: Number(params.get('size')) || def.pageSize || 25,
  };
  const update = (patch: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '') next.delete(k);
      else next.set(k, String(v));
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  return { state, update };
}

const DENSITY_KEY = 'toprock:table-density';
const readLs = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeLs = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode — the choice just isn't remembered */
  }
};
const Kbd = ({ children }: { children: ReactNode }) => <kbd className="rounded border border-b-2 border-slate-300 bg-white px-1 font-sans text-[10.5px] text-muted">{children}</kbd>;

export function ResourceList({ resourceKey, basePath, title, subtitle, actions, fixedFilters, hideHeader, createLabel, statusOptions, altView }: { resourceKey: string; basePath: string; title?: string; subtitle?: ReactNode; actions?: ReactNode; fixedFilters?: Record<string, string>; hideHeader?: boolean; createLabel?: string; statusOptions?: readonly string[]; /** Another way to show the records (e.g. the BOQ as in Excel), shown first. */ altView?: { label: string; element: ReactNode } }) {
  const def = RESOURCES[resourceKey];
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const navigate = useNavigate();
  const { state, update } = useListState(def);
  const [viewParams, setViewParams] = useSearchParams();
  const [search, setSearch] = useState(state.q);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [density, setDensity] = useState<'comfort' | 'compact'>(() => readLs(DENSITY_KEY, 'comfort'));
  const [hidden, setHidden] = useState<string[]>(() => readLs(`toprock:cols:${resourceKey}`, []));
  const [views, setViews] = useState<Array<{ name: string; query: string }>>(() => readLs(`toprock:views:${resourceKey}`, []));
  const [viewName, setViewName] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const peekId = viewParams.get('peek');
  const params = { page: state.page, pageSize: state.pageSize, sort: state.sort, dir: state.dir, q: state.q, from: state.from, to: state.to, ...Object.fromEntries(Object.entries(state.filters).filter(([, v]) => v)), ...fixedFilters };
  const q = useQuery({ queryKey: ['p', 'list', resourceKey, projectId, params], queryFn: () => api.get<Paged<Rec>>(resourcePath(def, projectId), params), enabled: !def.projectScoped || !!projectId, placeholderData: (prev) => prev });
  const filterFields = def.fields.filter((f) => (f.filter || f.name === 'status') && !(fixedFilters && f.name in fixedFilters));
  const statusField = filterFields.find((f) => f.name === 'status');
  const statusOpts = (statusOptions ?? def.statusOptions ?? def.manualStatuses ?? (def.workflow ? ['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED', 'CANCELLED'] : statusField?.options ?? [])) as ReadonlyArray<string | { value: string; label: string }>;
  const statusValues = statusOpts.map((o) => (typeof o === 'string' ? o : o.value));
  const statusLabel = (v: string) => {
    const o = statusOpts.find((x) => (typeof x === 'string' ? x : x.value) === v);
    return o === undefined ? humanize(v) : typeof o === 'string' ? humanize(o) : o.label;
  };
  // One light count query per status view (page size 1), so every tab shows how many records it holds.
  const countBase = Object.fromEntries(Object.entries(params).filter(([k]) => !['status', 'page', 'pageSize'].includes(k)));
  const counts = useQueries({
    queries: (statusField ? ['', ...statusValues] : []).map((v) => ({
      queryKey: ['p', 'list-count', resourceKey, projectId, countBase, v],
      queryFn: () => api.get<Paged<Rec>>(resourcePath(def, projectId), { ...countBase, page: 1, pageSize: 1, ...(v ? { status: v } : {}) }),
      enabled: !def.projectScoped || !!projectId,
      staleTime: 30_000,
    })),
  });
  const countOf = (i: number) => counts[i]?.data?.total;

  const allListFields = def.fields.filter((f) => f.list);
  const peekOpen = !!viewParams.get('peek');
  // With the side panel open, category-style columns step aside so amount, payment and status stay in view.
  const listFields = allListFields.filter((f, i) => i === 0 || (!hidden.includes(f.name) && !(peekOpen && f.type === 'select' && !['status', 'result', 'priority', 'severity', 'paymentStatus'].includes(f.name))));
  const isLongText = (f: FieldDef) => (f.type === 'text' || f.type === 'textarea' || f.type === 'ref' || f.type === 'select') && !['status', 'result', 'priority', 'severity', 'paymentStatus'].includes(f.name);
  const columns: Column<Rec>[] = listFields.map((f, i) => ({
    key: f.name,
    header: f.label.replace(/\s*\(.*\)$/, ''),
    sortable: !!(f.sortable || f.list) && f.type !== 'ref' && f.type !== 'tags',
    align: ['money', 'decimal', 'int', 'percent'].includes(f.type) ? 'right' : 'left',
    hideOnMobile: i > 3,
    truncate: i > 0 && isLongText(f),
    title: i > 0 && isLongText(f) ? (r) => (f.type === 'ref' ? (r._labels?.[f.name] ?? undefined) : r[f.name] ? String(f.type === 'select' ? humanize(String(r[f.name])) : r[f.name]) : undefined) : undefined,
    className: f.type === 'date' ? 'text-muted' : f.type === 'money' ? 'font-semibold' : undefined,
    cell: (r) => (i === 0 ? <span className="font-semibold text-brand-600">{renderValue(f, r, project?.currency, 'list')}</span> : renderValue(f, r, project?.currency, 'list')),
  }));
  const items = q.data?.items;
  const total = q.data?.total ?? 0;
  const headMoney = allListFields.find((f) => f.name === 'total') ?? allListFields.find((f) => f.type === 'money');
  const sumOf = (rows: Rec[]) => (headMoney ? rows.reduce((a, r) => a + (Number(r[headMoney.name]) || 0), 0) : 0);
  const hasPayment = def.fields.some((f) => f.name === 'paymentStatus');
  const hasDue = def.fields.some((f) => f.name === 'dueDate');
  const unpaid = items && hasPayment ? items.filter((r) => r.paymentStatus && r.paymentStatus !== 'PAID') : [];
  const overdue = items && hasDue ? items.filter((r) => isOverdue(r)) : [];
  const dateField = def.fields.find((f) => f.name === def.defaultSort?.field && f.type === 'date') ?? def.fields.find((f) => f.type === 'date' && f.list);
  const otherFilters = filterFields.filter((f) => f.name !== 'status' || !statusField);
  const chips = [
    ...otherFilters
      .filter((f) => state.filters[f.name])
      .map((f) => {
        const v = state.filters[f.name];
        const shown = f.type === 'boolean' ? (v === 'true' ? 'yes' : 'no') : f.type === 'ref' ? (q.data?.items.find((r) => r[f.name] === v)?._labels?.[f.name]?.split(' — ')[0] ?? 'selected') : f.suggestions?.includes(v) ? v : humanize(v);
        return { key: f.name, label: `${f.label.replace(/\s*\(.*\)$/, '')}: ${shown}`, clear: () => update({ [f.name]: '' }) };
      }),
    ...(state.from || state.to ? [{ key: 'date', label: `Date: ${state.from ? formatDate(state.from) : '…'} – ${state.to ? formatDate(state.to) : '…'}`, clear: () => update({ from: '', to: '' }) }] : []),
  ];
  const canCreate = can(`${def.area}.manage`);
  const selectedRows = (items ?? []).filter((r) => selected.has(r.id));
  const canSubmitAll = def.workflow && selectedRows.length > 0 && selectedRows.every((r) => ['DRAFT', 'RETURNED'].includes(String(r.status)));
  const bulkSubmit = useMutation({
    mutationFn: async () => {
      let ok = 0;
      for (const r of selectedRows) {
        try {
          await api.post(`${resourcePath(def, projectId, r.id)}/submit`, {});
          ok += 1;
        } catch (e) {
          toast.error(`${String(r.number ?? r.id)}: ${(e as Error).message}`);
        }
      }
      return ok;
    },
    onSuccess: (ok) => {
      if (ok) toast.success(`${ok} submitted for approval`);
      setSelected(new Set());
      void qc.invalidateQueries({ queryKey: ['p'] });
    },
  });
  const exportRows = (rows: Rec[], name: string) => downloadCsv(name, allListFields.map((f) => ({ key: f.name, label: f.label })), rows.map((r) => Object.fromEntries(allListFields.map((f) => [f.name, f.type === 'ref' ? (r._labels?.[f.name] ?? '') : (r[f.name] as string)]))));

  const setPeek = (id: string | null) => {
    const n = new URLSearchParams(viewParams);
    if (id) n.set('peek', id);
    else n.delete('peek');
    setViewParams(n, { replace: true });
  };
  const peekIndex = items && peekId ? items.findIndex((r) => r.id === peekId) : -1;
  const wide = typeof window !== 'undefined' && window.matchMedia?.('(min-width: 1280px)').matches;
  // Ask the app shell for the narrow menu while the side panel is open on a wide screen.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('toprock:peek', { detail: !!peekId && !!wide }));
    return () => void window.dispatchEvent(new CustomEvent('toprock:peek', { detail: false }));
  }, [peekId, wide]);
  // "/" jumps to search, as the footer hint says.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === '/' && !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setSelected(new Set()), [resourceKey, projectId, state.page, state.q, JSON.stringify(state.filters)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!can(`${def.area}.view`)) return <PermissionDenied />;
  const titleField = listFields[0];
  const showAlt = !!altView && viewParams.get('view') !== 'list';
  const viewToggle = altView && (
    <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-sm" role="group" aria-label="View">
      {[{ v: 'alt', l: altView.label }, { v: 'list', l: 'List' }].map((o) => (
        <button key={o.v} type="button" className={cx('rounded-md px-3 py-1.5', (o.v === 'alt') === showAlt ? 'bg-navy-800 text-white' : 'text-muted hover:text-ink')} onClick={() => { const n = new URLSearchParams(viewParams); if (o.v === 'list') n.set('view', 'list'); else n.delete('view'); setViewParams(n, { replace: true }); }}>
          {o.l}
        </button>
      ))}
    </div>
  );
  const currentQuery = (() => {
    const n = new URLSearchParams(viewParams);
    ['page', 'peek', 'view'].forEach((k) => n.delete(k));
    return n.toString();
  })();
  const saveView = () => {
    const name = viewName.trim();
    if (!name) return;
    const next = [...views.filter((v) => v.name !== name), { name, query: currentQuery }];
    setViews(next);
    writeLs(`toprock:views:${resourceKey}`, next);
    setViewName('');
    toast.success(`View “${name}” saved`);
  };
  const tabCls = (on: boolean) => cx('-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 pb-2.5 pt-3 text-[13px] transition', on ? 'border-navy-800 font-semibold text-ink' : 'border-transparent text-muted hover:text-ink');
  const tbBtn = 'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#e3e8f0] bg-white px-2.5 text-[12.5px] text-muted hover:text-ink';

  const table = (
    <Card bodyClassName="p-0" className="relative min-w-0 flex-1 overflow-hidden">
      <div className="flex items-end gap-0.5 overflow-x-auto border-b border-[#e9edf3] px-3" role="group" aria-label="Views">
        {statusField &&
          ['', ...statusValues].map((v, i) => {
            const on = (state.filters.status ?? '') === v && !views.some((x) => x.query === currentQuery);
            const n = countOf(i);
            return (
              <button key={v || 'all'} aria-pressed={on} onClick={() => update({ status: v })} className={tabCls(on)}>
                {v === '' ? 'All' : statusLabel(v)}
                {n !== undefined && <span className={cx('text-[11.5px] font-medium', on ? 'text-muted' : 'text-slate-500', ['OVERDUE', 'REJECTED', 'EXCEPTION', 'DISPUTED'].includes(v) && n > 0 && 'font-bold text-red-600')}>{n.toLocaleString('en-IN')}</span>}
              </button>
            );
          })}
        {views.map((v) => (
          <span key={v.name} className={cx(tabCls(v.query === currentQuery), 'pe-1')}>
            <button aria-pressed={v.query === currentQuery} onClick={() => setViewParams(new URLSearchParams(v.query), { replace: true })}>
              {v.name}
            </button>
            <button
              aria-label={`Delete view ${v.name}`}
              className="rounded p-0.5 text-slate-500 hover:text-red-600"
              onClick={() => {
                const next = views.filter((x) => x.name !== v.name);
                setViews(next);
                writeLs(`toprock:views:${resourceKey}`, next);
              }}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <RPopover.Root>
          <RPopover.Trigger className="-mb-px whitespace-nowrap border-b-2 border-transparent px-2.5 pb-2.5 pt-3 text-[13px] font-medium text-brand-600 hover:text-navy-800">＋ Save view</RPopover.Trigger>
          <RPopover.Portal>
            <RPopover.Content align="start" sideOffset={6} className="z-50 w-64 rounded-xl border border-line bg-white p-3 shadow-xl">
              <form onSubmit={(e) => (e.preventDefault(), saveView())} className="space-y-2">
                <label className="label" htmlFor="view-name">Save the current filters as a view</label>
                <Input id="view-name" autoFocus value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder="e.g. Unpaid this month" />
                <RPopover.Close asChild>
                  <Button type="submit" size="sm" className="w-full" disabled={!viewName.trim()} onClick={saveView}>
                    Save view
                  </Button>
                </RPopover.Close>
                <p className="text-[11px] text-muted">Saved on this device.</p>
              </form>
            </RPopover.Content>
          </RPopover.Portal>
        </RPopover.Root>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-[#e9edf3] px-3 py-2.5">
        <form className="relative w-full sm:w-64" onSubmit={(e) => (e.preventDefault(), update({ q: search }))}>
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input ref={searchRef} value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => search !== state.q && update({ q: search })} placeholder="Search…" className="h-8 py-1 ps-8 pe-8 text-[13px]" aria-label={`Search ${lowerLabel(def.plural)}`} />
          <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2">
            <Kbd>/</Kbd>
          </span>
        </form>
        {(otherFilters.length > 0 || dateField) && (
          <RPopover.Root>
            <RPopover.Trigger className={tbBtn}>
              <SlidersHorizontal className="h-3.5 w-3.5" /> Filters
              {chips.length > 0 && <span className="rounded-full bg-navy-800 px-1.5 text-[10.5px] font-semibold text-white">{chips.length}</span>}
            </RPopover.Trigger>
            <RPopover.Portal>
              <RPopover.Content align="start" sideOffset={6} className="z-50 w-[min(22rem,calc(100vw-2rem))] space-y-3 rounded-xl border border-line bg-white p-4 shadow-xl">
                {otherFilters.map((f) => (
                  <div key={f.name}>
                    <label className="label">{f.label}</label>
                    {f.type === 'ref' ? (
                      <RefSelect source={f.ref!} value={state.filters[f.name] || null} placeholder={`All ${lowerLabel(f.label)}`} label={f.label} onChange={(v) => update({ [f.name]: v ?? '' })} />
                    ) : f.type === 'boolean' ? (
                      <Select aria-label={f.label} options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} placeholder="Any" value={state.filters[f.name]} onChange={(e) => update({ [f.name]: e.target.value })} />
                    ) : (
                      <Select aria-label={f.label} options={(f.name === 'status' ? statusOpts : (f.options ?? f.suggestions?.map((x) => ({ value: x, label: x })) ?? [])) as Array<string | { value: string; label: string }>} placeholder={`All ${lowerLabel(f.label)}`} value={state.filters[f.name]} onChange={(e) => update({ [f.name]: e.target.value })} />
                    )}
                  </div>
                ))}
                {dateField && (
                  <div>
                    <label className="label">{dateField.label}</label>
                    <div className="flex items-center gap-1.5">
                      <Input type="date" aria-label="From date" value={state.from} onChange={(e) => update({ from: e.target.value })} />
                      <span className="text-xs text-muted">to</span>
                      <Input type="date" aria-label="To date" value={state.to} onChange={(e) => update({ to: e.target.value })} />
                    </div>
                  </div>
                )}
                {chips.length > 0 && (
                  <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => update({ ...Object.fromEntries(otherFilters.map((f) => [f.name, ''])), from: '', to: '' })}>
                    Clear all filters
                  </button>
                )}
              </RPopover.Content>
            </RPopover.Portal>
          </RPopover.Root>
        )}
        {chips.map((c) => (
          <span key={c.key} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#b9cdf0] bg-[#eef4fd] px-2.5 text-[12.5px] font-medium text-[#1d4f9e]">
            {c.label}
            <button aria-label={`Clear ${c.label}`} onClick={c.clear} className="rounded hover:text-red-600">
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <div className="ms-auto hidden items-center gap-2 md:flex">
          <button className={tbBtn} onClick={() => { const d = density === 'comfort' ? 'compact' : 'comfort'; setDensity(d); writeLs(DENSITY_KEY, d); }} aria-label={`Density: ${density === 'comfort' ? 'comfortable' : 'compact'}`}>
            <Rows3 className="h-3.5 w-3.5" /> {density === 'comfort' ? 'Density' : 'Compact'}
          </button>
          <RPopover.Root>
            <RPopover.Trigger className={tbBtn}>
              <Settings2 className="h-3.5 w-3.5" /> Columns
            </RPopover.Trigger>
            <RPopover.Portal>
              <RPopover.Content align="end" sideOffset={6} className="z-50 w-56 rounded-xl border border-line bg-white p-2 shadow-xl">
                <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Show columns</p>
                {allListFields.map((f, i) => (
                  <label key={f.name} className={cx('flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px]', i === 0 ? 'text-muted' : 'cursor-pointer hover:bg-slate-50')}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#1f5fbf]"
                      disabled={i === 0}
                      checked={i === 0 || !hidden.includes(f.name)}
                      onChange={(e) => {
                        const next = e.target.checked ? hidden.filter((h) => h !== f.name) : [...hidden, f.name];
                        setHidden(next);
                        writeLs(`toprock:cols:${resourceKey}`, next);
                      }}
                    />
                    {f.label}
                  </label>
                ))}
              </RPopover.Content>
            </RPopover.Portal>
          </RPopover.Root>
        </div>
      </div>

      <DataTable
        caption={def.plural}
        columns={columns}
        rows={items}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        onRowClick={(r) => (wide ? setPeek(r.id) : navigate(`${basePath}/${r.id}`))}
        activeKey={peekId}
        selection={{ selected, onChange: setSelected }}
        maxHeight={hideHeader ? 'calc(100dvh - 18rem)' : 'calc(100dvh - 23rem)'}
        dense={density === 'compact'}
        sort={{ field: state.sort, dir: state.dir }}
        onSort={(field) => update({ sort: field, dir: state.sort === field && state.dir === 'asc' ? 'desc' : 'asc' })}
        empty={{ title: `No ${lowerLabel(def.plural)} found`, description: state.q || Object.values(state.filters).some(Boolean) ? 'Try clearing the filters.' : canCreate ? `Create the first ${lowerLabel(def.label)}${def.projectScoped ? ' for this project' : ''}.` : undefined, action: canCreate ? <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => navigate(`${basePath}/new`)}>New {lowerLabel(def.label)}</Button> : undefined }}
        mobileCard={(r) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-navy-800">{renderValue(titleField, r, project?.currency)}</p>
              <p className="mt-0.5 truncate text-xs text-muted">{listFields.slice(1, 3).map((f) => (f.type === 'ref' ? r._labels?.[f.name] : f.type === 'date' ? formatDate(String(r[f.name] ?? '')) : f.type === 'boolean' ? (r[f.name] ? f.label : `Not ${lowerLabel(f.label)}`) : r[f.name] ? humanize(String(r[f.name])) : null)).filter(Boolean).join(' · ')}</p>
            </div>
            <div className="shrink-0 text-end text-sm">
              {headMoney && r[headMoney.name] != null && <p className="mb-0.5 font-semibold tabular-nums">{formatMoneyShort(String(r[headMoney.name]), project?.currency)}</p>}
              {hasDue && isOverdue(r) ? <p className="text-xs font-semibold text-red-600">{overdueText(r)}</p> : 'status' in r ? <StatusBadge status={String(r.status)} quiet /> : null}
            </div>
          </div>
        )}
      />

      {items && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[#e3e8f0] bg-slate-50 px-4 py-2 text-[12.5px] text-muted">
          <span>
            {items.length.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}
          </span>
          {headMoney && (
            <span>
              {total > items.length ? 'Page total' : 'Total'} <b className="tabular-nums text-ink">{formatMoneyShort(sumOf(items), project?.currency)}</b>
            </span>
          )}
          {hasPayment && headMoney && (
            <span>
              Unpaid <b className="tabular-nums text-ink">{formatMoneyShort(sumOf(unpaid), project?.currency)}</b>
            </span>
          )}
          {hasDue && headMoney && overdue.length > 0 && (
            <span>
              Overdue <b className="tabular-nums text-red-600">{formatMoneyShort(sumOf(overdue), project?.currency)}</b>
            </span>
          )}
          <span className="ms-auto hidden items-center gap-1 lg:flex">
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> move · <Kbd>Space</Kbd> select · <Kbd>Enter</Kbd> open
          </span>
        </div>
      )}
      {q.data && q.data.total > q.data.pageSize && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => update({ page: p })}
          extra={
            <Select
              className="h-8 w-auto py-1 pe-8 text-xs"
              aria-label="Rows per page"
              options={[...new Set([25, 50, 100, 500, def.pageSize ?? 25])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n} / page` })).concat([{ value: '1000', label: 'Show all' }])}
              value={String(state.pageSize)}
              onChange={(e) => update({ size: e.target.value === String(def.pageSize ?? 25) ? undefined : e.target.value })}
            />
          }
        />
      )}

      {selectedRows.length > 0 && (
        <div className="fixed bottom-24 left-1/2 z-40 flex -translate-x-1/2 lg:bottom-20 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0f172a] py-2 ps-3.5 pe-2 text-[12.5px] text-white shadow-[0_14px_30px_-10px_rgba(15,23,42,0.55)]" role="toolbar" aria-label="Bulk actions">
          <span>
            {selectedRows.length} selected{headMoney ? <> · <b className="tabular-nums">{formatMoneyShort(sumOf(selectedRows), project?.currency)}</b></> : null}
          </span>
          <span className="mx-1 h-5 w-px bg-white/20" aria-hidden />
          {canSubmitAll && (
            <button className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-semibold text-[#0f172a] hover:bg-slate-100" disabled={bulkSubmit.isPending} onClick={() => bulkSubmit.mutate()}>
              <Send className="h-3.5 w-3.5" /> Submit for approval
            </button>
          )}
          <button className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/20" onClick={() => exportRows(selectedRows, `${def.key}-selected.csv`)}>
            <Download className="h-3.5 w-3.5" /> Export
          </button>
          <button className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20" aria-label="Clear selection" onClick={() => setSelected(new Set())}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </Card>
  );

  return (
    <>
      {!hideHeader && (
        <PageHeader
          title={title ?? def.plural}
          subtitle={subtitle ?? def.description}
          actions={
            <>
              {viewToggle}
              {actions}
              <Button variant="outline" icon={<Download className="h-4 w-4" />} disabled={!items?.length} onClick={() => exportRows(items ?? [], `${def.key}.csv`)}>
                Export
              </Button>
              {canCreate && (
                <Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate(`${basePath}/new`)}>
                  {createLabel ?? `New ${lowerLabel(def.label)}`}
                </Button>
              )}
            </>
          }
        />
      )}
      {showAlt ? (
        altView!.element
      ) : peekId && wide ? (
        <div className="flex items-start gap-3.5">
          {table}
          <div className="sticky top-4 w-[392px] shrink-0">
            <RecordPeek
              def={def}
              id={peekId}
              row={items?.find((r) => r.id === peekId)}
              basePath={basePath}
              position={{ index: Math.max(0, peekIndex), total: items?.length ?? 0 }}
              onClose={() => setPeek(null)}
              onStep={(d) => {
                const next = items?.[peekIndex + d];
                if (next) setPeek(next.id);
              }}
            />
          </div>
        </div>
      ) : (
        table
      )}
    </>
  );
}

/** A due date in the past on something not yet fully paid. */
function isOverdue(r: Rec) {
  const due = typeof r.dueDate === 'string' ? r.dueDate.slice(0, 10) : '';
  if (!due || due >= todayIso()) return false;
  return !['PAID', 'CANCELLED', 'CLOSED', 'REJECTED'].includes(String(r.status)) && r.paymentStatus !== 'PAID';
}
function overdueText(r: Rec) {
  const days = Math.round((new Date(todayIso()).getTime() - new Date(String(r.dueDate).slice(0, 10)).getTime()) / 86_400_000);
  return `Overdue ${days}d`;
}

export interface ExtensionContext {
  def: ResourceDef;
  record: Rec;
  projectId: string;
  basePath: string;
  refetch: () => void;
  can: (p: string) => boolean;
}

export function ResourceDetail({ resourceKey, basePath, breadcrumbs }: { resourceKey: string; basePath: string; breadcrumbs?: Array<{ label: string; to?: string }> }) {
  const def = RESOURCES[resourceKey];
  const { id = '' } = useParams();
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('details');
  const [confirm, setConfirm] = useState<null | 'submit' | 'cancel' | 'delete'>(null);
  const q = useQuery({ queryKey: ['p', 'rec', resourceKey, id], queryFn: () => api.get<Rec>(resourcePath(def, projectId, id)), enabled: !def.projectScoped || !!projectId });
  const refetch = () => {
    void qc.invalidateQueries({ queryKey: ['p'] });
  };
  const action = useMutation({
    mutationFn: ({ kind, reason }: { kind: 'submit' | 'cancel' | 'delete'; reason?: string }) =>
      kind === 'submit' ? api.post(`${resourcePath(def, projectId, id)}/submit`, { comment: reason }) : kind === 'cancel' ? api.post(`${resourcePath(def, projectId, id)}/cancel`, { reason }) : api.del(resourcePath(def, projectId, id)),
    onSuccess: (_d, v) => {
      toast.success(v.kind === 'submit' ? 'Submitted for approval' : v.kind === 'cancel' ? 'Cancelled' : 'Deleted');
      setConfirm(null);
      if (v.kind === 'delete') navigate(basePath);
      else refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const ext = EXTENSIONS[resourceKey];
  if (q.isLoading) return <Page><LoadingBlock rows={8} /></Page>;
  if (q.error || !q.data) return <Page><ErrorState error={q.error} onRetry={() => q.refetch()} /></Page>;
  const rec = q.data;
  const perms = rec._permissions ?? { canEdit: false, canSubmit: false, canDelete: false, canCancel: false };
  const ctx: ExtensionContext = { def, record: rec, projectId, basePath, refetch, can };
  const title = String(rec.number ?? rec[def.titleField] ?? def.label);
  const subtitleField = def.fields.find((f) => f.name === def.titleField && f.name !== 'number');
  const docType = def.model === 'measurement' ? String(rec.type) : def.docType;
  const fields = def.fields.filter((f) => f.type !== 'lines' && !f.hideInForm);
  const sections = fields.reduce<Record<string, FieldDef[]>>((acc, f) => {
    (acc[f.section ?? 'Details'] ??= []).push(f);
    return acc;
  }, {});
  const lineDefs = def.fields.filter((f) => f.type === 'lines');
  const tabs = [
    { value: 'details', label: 'Details' },
    ...lineDefs.map((l) => ({ value: `lines:${l.name}`, label: l.label, count: (rec[l.name] as unknown[] | undefined)?.length })),
    ...(ext?.panels?.(ctx) ?? []).map((p) => ({ value: p.value, label: p.label })),
    ...(def.workflow ? [{ value: 'approvals', label: 'Approvals' }] : []),
    ...(def.projectScoped ? [{ value: 'comments', label: 'Comments' }, ...(ATTACHABLE_MODELS.includes(def.model) ? [{ value: 'attachments', label: 'Attachments' }] : [])] : []),
    ...(['measurement', 'manpowerReport', 'siteDiary', 'grn', 'inspection', 'ncr', 'safetyIncident', 'equipmentLog', 'task', 'expense'].includes(def.model) ? [{ value: 'evidence', label: 'Photo evidence' }] : []),
    { value: 'history', label: 'History' },
  ];

  return (
    <Page>
      <PageHeader
        breadcrumbs={breadcrumbs ?? [{ label: def.plural, to: basePath }, { label: title }]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {title}
            {'status' in rec && <StatusBadge status={String(rec.status)} />}
          </span>
        }
        subtitle={subtitleField ? String(rec[subtitleField.name] ?? '') : undefined}
        actions={
          <>
            {ext?.actions?.(ctx)}
            {perms.canEdit && (
              <Button variant="outline" icon={<Pencil className="h-4 w-4" />} onClick={() => navigate(`${basePath}/${id}/edit`)}>
                Edit
              </Button>
            )}
            {perms.canSubmit && def.model !== 'measurement' && (
              <Button icon={<Send className="h-4 w-4" />} onClick={() => setConfirm('submit')}>
                Submit for approval
              </Button>
            )}
            {perms.canCancel && (
              <Button variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={() => setConfirm('cancel')}>
                Cancel
              </Button>
            )}
            {perms.canDelete && (
              <Button variant="ghost" className="text-red-600" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirm('delete')}>
                Delete
              </Button>
            )}
          </>
        }
      />
      {ext?.banner?.(ctx)}
      {def.workflow && docType && <PendingApprovalBar docType={docType} entityId={id} onOpen={() => setTab('approvals')} />}
      <Card bodyClassName="p-0">
        <Tabs value={tab} onValueChange={setTab} tabs={tabs} className="px-4 pt-1">
          <TabPanel value="details" className="space-y-6 py-5">
            {Object.entries(sections).map(([name, fs]) => (
              <section key={name}>
                {Object.keys(sections).length > 1 && <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{name}</h3>}
                <DescriptionList items={fs.filter((f) => f.type !== 'boolean' || rec[f.name] !== undefined).map((f) => ({ label: f.label, value: renderValue(f, rec, project?.currency), span: f.type === 'textarea' ? 3 : undefined }))} />
              </section>
            ))}
            <p className="text-xs text-muted">
              Created {formatDate(String(rec.createdAt ?? ''))} · Last updated {formatDate(String(rec.updatedAt ?? rec.createdAt ?? ''))}
            </p>
          </TabPanel>
          {lineDefs.map((l) => (
            <TabPanel key={l.name} value={`lines:${l.name}`} className="py-4">
              <LinesTable field={l} rows={(rec[l.name] as Rec[]) ?? []} currency={project?.currency} />
            </TabPanel>
          ))}
          {(ext?.panels?.(ctx) ?? []).map((p) => (
            <TabPanel key={p.value} value={p.value} className="py-4">
              {p.render()}
            </TabPanel>
          ))}
          {def.workflow && docType && (
            <TabPanel value="approvals" className="py-4">
              <ApprovalTimeline docType={docType} entityId={id} onChanged={refetch} />
            </TabPanel>
          )}
          <TabPanel value="comments" className="py-4">
            <CommentsPanel entityType={def.model} entityId={id} />
          </TabPanel>
          <TabPanel value="attachments" className="py-4">
            <AttachmentsPanel entityType={def.model} entityId={id} canUpload={can(`${def.area}.manage`)} />
          </TabPanel>
          <TabPanel value="evidence" className="py-4">
            <LinkedEvidence linkedType={def.model} linkedId={id} />
          </TabPanel>
          <TabPanel value="history" className="py-4">
            <AuditTimeline entityType={def.model} entityId={id} />
          </TabPanel>
        </Tabs>
      </Card>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'submit' ? 'Submit for approval?' : confirm === 'cancel' ? `Cancel this ${lowerLabel(def.label)}?` : `Delete this ${lowerLabel(def.label)}?`}
        message={confirm === 'submit' ? 'The document will be locked and routed to the approvers configured for this document type and amount.' : confirm === 'cancel' ? 'Cancelled documents stay in the register for audit and cannot be reopened.' : 'This permanently removes the draft record.'}
        requireReason={confirm === 'cancel'}
        tone={confirm === 'submit' ? 'primary' : 'danger'}
        confirmLabel={confirm === 'submit' ? 'Submit' : confirm === 'cancel' ? 'Cancel document' : 'Delete'}
        loading={action.isPending}
        onConfirm={(reason) => confirm && action.mutate({ kind: confirm, reason })}
      />
    </Page>
  );
}

export function LinesTable({ field, rows, currency }: { field: FieldDef; rows: Rec[]; currency?: string }) {
  const cols = (field.lines ?? []).filter((f) => !f.hideInForm);
  if (!rows.length) return <p className="text-sm text-muted">No lines.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <thead className="bg-slate-50">
          <tr>
            <th className="px-3 py-2 text-start text-xs font-semibold text-muted">#</th>
            {cols.map((c) => (
              <th key={c.name} className={cx('whitespace-nowrap px-3 py-2 text-xs font-semibold text-muted', ['money', 'decimal', 'int', 'percent'].includes(c.type) ? 'text-end' : 'text-start')}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i} className="border-t border-line">
              <td className="px-3 py-2 text-muted">{i + 1}</td>
              {cols.map((c) => (
                <td key={c.name} className={cx('px-3 py-2', ['money', 'decimal', 'int', 'percent'].includes(c.type) && 'text-end tabular-nums')}>
                  {renderValue(c, r, currency)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DAY = 86_400_000;
const isoPlus = (iso: string, days: number) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Values for a New form copied from an earlier record (see ResourceDef.copyLatest). */
export function copyValues(def: ResourceDef, rec: Rec, today = todayIso()): Record<string, unknown> {
  const cl = def.copyLatest!;
  const out: Record<string, unknown> = {};
  const has = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
  for (const name of cl.fields) {
    const f = def.fields.find((x) => x.name === name);
    if (!f || !has(rec[name])) continue;
    if (f.type === 'lines' && Array.isArray(rec[name])) {
      const keep = (f.lines ?? []).filter((lf) => !lf.readOnly).map((lf) => lf.name);
      out[name] = (rec[name] as Array<Record<string, unknown>>).map((l) => ({ ...Object.fromEntries(keep.filter((k) => k in l).map((k) => [k, l[k]])), _labels: l._labels }));
    } else out[name] = rec[name];
  }
  for (const [target, sources] of Object.entries(cl.from ?? {})) {
    const v = sources.map((k) => rec[k]).find(has);
    if (v !== undefined) out[target] = v;
  }
  for (const name of cl.today ?? []) out[name] = today;
  // Move dates by the days since the record was made, never before today (e.g. "required by" 7 days after the request).
  const made = String(rec[cl.sortField ?? 'createdAt'] ?? rec.createdAt ?? '').slice(0, 10);
  const gap = made ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${made}T00:00:00Z`)) / DAY) : 0;
  for (const name of cl.shift ?? []) {
    const v = rec[name];
    if (typeof v !== 'string' || !v) continue;
    const moved = isoPlus(v, gap);
    out[name] = moved < today ? today : moved;
  }
  return out;
}

export function ResourceCreate({ resourceKey, basePath, initial: initialProp, title }: { resourceKey: string; basePath: string; initial?: Record<string, unknown>; title?: string }) {
  const def = RESOURCES[resourceKey];
  const projectId = useProjectId();
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [copied, setCopied] = useState<{ values: Record<string, unknown>; from: string } | null>(null);
  const initial = useMemo(() => ({ ...Object.fromEntries([...params.entries()].filter(([k]) => def.fields.some((f) => f.name === k))), ...initialProp, ...copied?.values }), [params, def, initialProp, copied]);
  const cl = def.copyLatest;
  const manage = can(`${def.area}.manage`);
  // The latest records, newest first; with `mine`, the first one this user made.
  const latest = useQuery({
    queryKey: ['p', 'latest', def.key, projectId],
    queryFn: () => api.get<Paged<Rec>>(resourcePath(def, projectId), { sort: cl!.sortField ?? 'createdAt', dir: 'desc', pageSize: 25 }),
    enabled: !!cl && manage,
  });
  const source = latest.data?.items.find((r) => !cl?.mine || !def.creatorField || r[def.creatorField] === me?.user.id);
  const copy = useMutation({
    mutationFn: () => api.get<Rec>(resourcePath(def, projectId, source!.id)),
    onSuccess: (rec) => setCopied({ values: copyValues(def, rec), from: `${String(rec.number ?? lowerLabel(def.label))} of ${formatDate(String(rec[cl!.sortField ?? 'createdAt'] ?? rec.createdAt))}` }),
    onError: (e: Error) => toast.error(e.message),
  });
  if (!manage) return <Page><PermissionDenied /></Page>;
  const sourceDate = source ? formatDate(String(source[cl!.sortField ?? 'createdAt'] ?? source.createdAt), { day: '2-digit', month: 'short' }) : '';
  return (
    <Page className="max-w-5xl">
      <PageHeader
        breadcrumbs={[{ label: def.plural, to: basePath }, { label: 'New' }]}
        title={title ?? `New ${lowerLabel(def.label)}`}
        actions={
          source && !copied ? (
            <Button variant="success" icon={<Copy className="h-4 w-4" />} loading={copy.isPending} onClick={() => copy.mutate()}>
              {`Same as ${String(source.number ?? 'last')} (${sourceDate})`}
            </Button>
          ) : undefined
        }
      />
      {copied && (
        <p className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          Started from {copied.from}. Change what is different today, then save.{' '}
          <button type="button" className="font-medium underline" onClick={() => setCopied(null)}>
            Start empty instead
          </button>
        </p>
      )}
      <Card>
        <ResourceForm
          key={copied ? `copy:${copied.from}` : 'new'}
          def={def}
          mode="create"
          initial={initial}
          draftKey={copied ? undefined : `${projectId}:${def.key}:new`}
          onCancel={() => navigate(basePath)}
          onSubmit={async (body) => {
            // Site forms filled in without a connection wait in the outbox and are sent when it returns.
            if (OFFLINE_RESOURCES.has(def.key)) {
              const queue = async () => {
                const when = typeof (body as Record<string, unknown>).date === 'string' ? ` · ${isoToDmy(String((body as Record<string, unknown>).date))}` : '';
                await enqueue({ path: resourcePath(def, projectId), body, label: `${def.label}${when}`, basePath });
                toast.success(`${def.label} saved on this phone. It will be sent when you are back online.`);
                navigate(basePath, { replace: true });
              };
              if (!navigator.onLine) return queue();
              try {
                const rec = await api.post<Rec>(resourcePath(def, projectId), body);
                toast.success(`${def.label} ${String(rec.number ?? '')} saved`);
                void qc.invalidateQueries({ queryKey: ['p'] });
                navigate(`${basePath}/${rec.id}`, { replace: true });
              } catch (e) {
                if (isOffline(e)) return queue();
                throw e;
              }
              return;
            }
            const rec = await api.post<Rec>(resourcePath(def, projectId), body);
            toast.success(`${def.label} ${String(rec.number ?? '')} saved`);
            void qc.invalidateQueries({ queryKey: ['p'] });
            navigate(`${basePath}/${rec.id}`, { replace: true });
          }}
        />
      </Card>
    </Page>
  );
}

export function ResourceEdit({ resourceKey, basePath }: { resourceKey: string; basePath: string }) {
  const def = RESOURCES[resourceKey];
  const { id = '' } = useParams();
  const projectId = useProjectId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p', 'rec', resourceKey, id], queryFn: () => api.get<Rec>(resourcePath(def, projectId, id)) });
  if (q.isLoading) return <Page><LoadingBlock rows={8} /></Page>;
  if (q.error || !q.data) return <Page><ErrorState error={q.error} /></Page>;
  if (!q.data._permissions?.canEdit) return <Page><PermissionDenied message="This record cannot be edited in its current status." /></Page>;
  const title = String(q.data.number ?? q.data[def.titleField] ?? def.label);
  return (
    <Page className="max-w-5xl">
      <PageHeader breadcrumbs={[{ label: def.plural, to: basePath }, { label: title, to: `${basePath}/${id}` }, { label: 'Edit' }]} title={`Edit ${title}`} />
      <Card>
        <ResourceForm
          def={def}
          mode="update"
          record={q.data}
          onCancel={() => navigate(`${basePath}/${id}`)}
          onSubmit={async (body) => {
            await api.patch(resourcePath(def, projectId, id), body);
            toast.success('Changes saved');
            void qc.invalidateQueries({ queryKey: ['p'] });
            navigate(`${basePath}/${id}`, { replace: true });
          }}
        />
      </Card>
    </Page>
  );
}

export function ModuleTabsNav({ tabs, active }: { tabs: Array<{ label: string; path: string }>; active: string }) {
  return (
    <nav className="-mt-1 mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label="Module sections">
      {tabs.map((t) => (
        <Link key={t.path} to={t.path} className={cx('whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium', active === t.path ? 'border-navy-800 text-navy-800' : 'border-transparent text-muted hover:text-ink')} aria-current={active === t.path ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
