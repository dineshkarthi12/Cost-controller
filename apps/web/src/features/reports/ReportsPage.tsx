import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, CalendarRange, Search } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatPct, formatQty } from '../../lib/format';
import { Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, PermissionDenied, StatusBadge, cx } from '../../components/ui';
import { ExportMenu } from '../../components/data/DataTable';
import { Page, PageHeader } from '../../components/layout/AppShell';
import { AS_OF_PRESETS, RANGE_PRESETS, asOfOf, matchingRange, rangeOf } from './periods';

type ColType = 'text' | 'money' | 'qty' | 'pct' | 'date' | 'int' | 'status';
interface CatalogEntry {
  key: string;
  title: string;
  group: string;
  description: string;
  dateFilter: boolean;
  dateMode: 'range' | 'asOf' | 'none';
  groupable: boolean;
}
type GroupBy = '' | 'day' | 'week' | 'month';
interface ReportData {
  key: string;
  title: string;
  group: string;
  columns: Array<{ key: string; label: string; type?: ColType }>;
  rows: Array<Record<string, unknown>>;
  totals?: Record<string, unknown>;
  notes?: string[];
  period?: string;
  showBy?: string | null;
}

export function cell(v: unknown, type: ColType | undefined, currency?: string) {
  if (v === null || v === undefined || v === '') return <span className="text-slate-500">—</span>;
  // A value that is not a number in a numeric column is shown as it is, never as a crash.
  if ((type === 'money' || type === 'qty' || type === 'pct') && !/^-?\d+(\.\d+)?(e-?\d+)?$/i.test(String(v).trim())) return String(v);
  switch (type) {
    case 'money':
      return formatMoney(String(v), currency);
    case 'qty':
      return formatQty(String(v), 3);
    case 'pct':
      return formatPct(String(v));
    case 'int':
      return String(v);
    case 'date':
      return formatDate(String(v));
    case 'status':
      return <StatusBadge status={String(v)} />;
    default:
      return String(v);
  }
}

const numeric = (t?: ColType) => t === 'money' || t === 'qty' || t === 'pct' || t === 'int';

export function ReportsPage() {
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const [params, setParams] = useSearchParams();
  const selected = params.get('r');
  const [search, setSearch] = useState('');
  // The period stays in the address, so it carries over from report to report and a link opens the same view.
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const by = (params.get('by') ?? '') as GroupBy;
  const setQuery = (next: Record<string, string | null>) =>
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(next)) {
        if (v) n.set(k, v);
        else n.delete(k);
      }
      return n;
    });
  const catalog = useQuery({ queryKey: ['p', 'reports', projectId], queryFn: () => api.get<{ reports: CatalogEntry[]; canExport: boolean }>(`/projects/${projectId}/reports`) });
  const def = catalog.data?.reports.find((r) => r.key === selected);
  const mode = def?.dateMode ?? 'none';
  const query: Record<string, string> = {
    ...(mode === 'range' ? { from, to } : mode === 'asOf' ? { to } : {}),
    ...(def?.groupable && by ? { groupBy: by } : {}),
  };
  const badRange = mode === 'range' && !!from && !!to && from > to;
  const report = useQuery({
    queryKey: ['p', 'report', projectId, selected, query],
    queryFn: () => api.get<ReportData>(`/projects/${projectId}/reports/${selected}`, query),
    enabled: !!selected && !!def && !badRange,
  });
  const groups = useMemo(() => {
    const m = new Map<string, CatalogEntry[]>();
    for (const r of catalog.data?.reports ?? []) {
      if (search && !`${r.title} ${r.description}`.toLowerCase().includes(search.toLowerCase())) continue;
      m.set(r.group, [...(m.get(r.group) ?? []), r]);
    }
    return [...m.entries()];
  }, [catalog.data, search]);
  if (!can('report.view')) return <Page><PermissionDenied /></Page>;
  const cur = project?.currency;
  const exportTo = (format: 'csv' | 'xlsx' | 'pdf') => {
    window.location.href = api.url(`/projects/${projectId}/reports/${selected}`, { format, ...query });
  };
  return (
    <Page>
      <PageHeader title="Reports & analytics" subtitle="Every figure is computed on the server from posted transactions at the time you open the report. Exports are audited." />
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <Card bodyClassName="p-0" className={cx(selected && 'hidden lg:block')}>
          <div className="border-b border-line p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 start-2.5 h-4 w-4 text-muted" />
              <Input className="ps-8" placeholder="Find a report" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Find a report" />
            </div>
          </div>
          {catalog.isLoading ? (
            <div className="p-3"><LoadingBlock rows={8} /></div>
          ) : catalog.error ? (
            <ErrorState error={catalog.error} />
          ) : (
            <nav className="max-h-[70vh] overflow-auto py-2" aria-label="Report catalogue">
              {groups.map(([g, items]) => (
                <div key={g} className="mb-2">
                  <p className="px-4 py-1 text-[11px] font-semibold tracking-wide text-muted uppercase">{g}</p>
                  {items.map((r) => (
                    <button key={r.key} type="button" onClick={() => setQuery({ r: r.key })} className={cx('block w-full px-4 py-1.5 text-start text-sm hover:bg-surface-50', selected === r.key && 'bg-brand-50 font-medium text-navy-800')}>
                      {r.title}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          )}
        </Card>
        <div className="min-w-0">
          {!selected || !def ? (
            <EmptyState icon={<BarChart3 className="h-6 w-6" />} title={selected && catalog.data ? 'Report not available' : 'Choose a report'} description={selected && catalog.data ? 'It does not exist or your role cannot view it.' : `${catalog.data?.reports.length ?? 0} reports are available to your role on this project.`} />
          ) : (
            <Card
              title={def.title}
              subtitle={def.description}
              actions={
                <>
                  <Button size="sm" variant="ghost" className="lg:hidden" onClick={() => setQuery({ r: null })}>All reports</Button>
                  {catalog.data?.canExport && <ExportMenu onExport={exportTo} disabled={!report.data?.rows.length} />}
                </>
              }
              bodyClassName="p-0"
            >
              <PeriodBar mode={mode} groupable={def.groupable} from={from} to={to} by={by} onChange={setQuery} period={report.data?.period} showBy={report.data?.showBy} />
              {badRange ? (
                <EmptyState title="Check the dates" description={'"From" must be on or before "To".'} />
              ) : report.isLoading ? (
                <div className="p-4"><LoadingBlock rows={6} /></div>
              ) : report.error ? (
                <ErrorState error={report.error} onRetry={() => report.refetch()} />
              ) : report.data && !report.data.rows.length ? (
                <EmptyState title="No data for this report" description={report.data.notes?.join(' ') || 'Nothing has been recorded yet for the selected filters.'} />
              ) : report.data ? (
                <>
                  <div tabIndex={0} className="focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-200 max-h-[70vh] overflow-auto">
                    <table className="w-full text-sm">
                      <caption className="sr-only">{def.title}</caption>
                      <thead className="sticky top-0 z-10 bg-surface-50 text-start text-xs text-muted">
                        <tr>
                          {report.data.columns.map((c) => (
                            <th key={c.key} scope="col" className={cx('px-3 py-2 font-medium whitespace-nowrap', numeric(c.type) && 'text-end')}>{c.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {report.data.rows.map((r, i) => (
                          <tr key={i} className="border-t border-line hover:bg-surface-50">
                            {report.data!.columns.map((c) => (
                              <td key={c.key} className={cx('px-3 py-1.5', numeric(c.type) && 'text-end tabular-nums whitespace-nowrap')}>{cell(r[c.key], c.type, cur)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                      {report.data.totals && (
                        <tfoot className="sticky bottom-0 bg-navy-50 font-semibold">
                          <tr className="border-t-2 border-navy-200">
                            {report.data.columns.map((c) => (
                              <td key={c.key} className={cx('px-3 py-2', numeric(c.type) && 'text-end tabular-nums whitespace-nowrap')}>{report.data!.totals![c.key] !== undefined ? cell(report.data!.totals![c.key], c.type === 'status' ? 'text' : c.type, cur) : ''}</td>
                            ))}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                  <div className="border-t border-line px-4 py-2 text-xs text-muted">
                    {report.data.rows.length} row(s){project?.isDemo ? ' · DEMO DATA, not real project figures' : ''}
                    {report.data.notes?.map((n) => <p key={n} className="mt-1">{n}</p>)}
                  </div>
                </>
              ) : null}
            </Card>
          )}
        </div>
      </div>
    </Page>
  );
}


/** Calendar bar above a report: quick periods, from / to (or "as on") dates, and day / week / month totals. */
function PeriodBar({ mode, groupable, from, to, by, onChange, period, showBy }: { mode: CatalogEntry['dateMode']; groupable: boolean; from: string; to: string; by: GroupBy; onChange: (q: Record<string, string | null>) => void; period?: string; showBy?: string | null }) {
  if (mode === 'none') {
    return (
      <p className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-xs text-muted">
        <CalendarRange className="h-4 w-4 shrink-0" />
        <span>Current position. This report has no date filter.</span>
      </p>
    );
  }
  const active = mode === 'range' ? matchingRange(from, to) : null;
  // "As on" a date after today (e.g. kept from "This month") is today.
  const today = asOfOf('today');
  const asOf = to && to <= today ? to : '';
  const chip = (on: boolean) => cx('rounded-full border px-3 py-1 text-xs font-medium transition-colors', on ? 'border-navy-700 bg-navy-700 text-white' : 'border-line bg-white text-ink hover:bg-surface-50');
  return (
    <div className="space-y-3 border-b border-line px-4 py-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick period">
        {mode === 'range' ? (
          <>
            {RANGE_PRESETS.map((p) => (
              <button key={p.key} type="button" aria-pressed={active === p.key} className={chip(active === p.key)} onClick={() => onChange(rangeOf(p.key))}>
                {p.label}
              </button>
            ))}
            <button type="button" aria-pressed={!from && !to} className={chip(!from && !to)} onClick={() => onChange({ from: null, to: null })}>
              All dates
            </button>
          </>
        ) : (
          AS_OF_PRESETS.map((p) => {
            const v = asOfOf(p.key);
            const on = p.key === 'today' ? !asOf || asOf === v : asOf === v;
            return (
              <button key={p.key} type="button" aria-pressed={on} className={chip(on)} onClick={() => onChange({ to: p.key === 'today' ? null : v })}>
                {p.label}
              </button>
            );
          })
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {mode === 'range' ? (
          <>
            <Field label="From"><Input type="date" value={from} onChange={(e) => onChange({ from: e.target.value })} /></Field>
            <Field label="To"><Input type="date" value={to} onChange={(e) => onChange({ to: e.target.value })} /></Field>
          </>
        ) : (
          <Field label="As on"><Input type="date" value={asOf} max={today} onChange={(e) => onChange({ to: e.target.value })} /></Field>
        )}
        {groupable && mode === 'range' && (
          <Field label="Show by">
            <div className="inline-flex overflow-hidden rounded-lg border border-line" role="group" aria-label="Show by">
              {([['', 'Each entry'], ['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']] as const).map(([v, label]) => (
                <button key={v || 'each'} type="button" aria-pressed={by === v} className={cx('px-3 py-1.5 text-sm', by === v ? 'bg-navy-700 font-medium text-white' : 'bg-white hover:bg-surface-50', v && 'border-s border-line')} onClick={() => onChange({ by: v || null })}>
                  {label}
                </button>
              ))}
            </div>
          </Field>
        )}
      </div>
      {period && (
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
          <CalendarRange className="h-3.5 w-3.5" />
          <span>Showing:</span>
          <b className="text-ink">{period}</b>
          {showBy && (
            <>
              <span>·</span>
              <span>Show by:</span>
              <b className="text-ink">{showBy}</b>
            </>
          )}
        </p>
      )}
    </div>
  );
}
