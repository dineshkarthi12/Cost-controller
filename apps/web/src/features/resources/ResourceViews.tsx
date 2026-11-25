import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, Copy, Download, Pencil, Plus, Search, Send, SlidersHorizontal, Trash2 } from 'lucide-react';
import { RESOURCES, humanize, lowerLabel, type FieldDef, type ResourceDef } from '@toprock/shared';
import { api, type Paged } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatMoneyShort, formatQty, todayIso } from '../../lib/format';
import { Badge, Button, Card, ConfirmDialog, DescriptionList, ErrorState, Input, LoadingBlock, PermissionDenied, Select, StatusBadge, TabPanel, Tabs, cx } from '../../components/ui';
import { DataTable, downloadCsv, FilterBar, type Column } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { ResourceForm } from '../../components/forms/ResourceForm';
import { ApprovalTimeline, AttachmentsPanel, AuditTimeline, CommentsPanel, LinkedEvidence } from '../../components/record/Panels';
import { Page, PageHeader } from '../../components/layout/AppShell';
import { EXTENSIONS } from './extensions';

export type Rec = Record<string, unknown> & { id: string; _labels?: Record<string, string | null>; _permissions?: { canEdit: boolean; canSubmit: boolean; canDelete: boolean; canCancel: boolean } };

export function resourcePath(def: ResourceDef, projectId: string, id?: string) {
  const base = def.projectScoped ? `/projects/${projectId}/r/${def.key}` : `/org/r/${def.key}`;
  return id ? `${base}/${id}` : base;
}

/** Lower-cases a label for use mid-sentence, keeping acronyms such as ITP, NCR or RFI. */

/** `list` mode is for table cells: whole-rupee money and quiet statuses. */
export function renderValue(f: FieldDef, rec: Rec, currency = 'INR', mode?: 'list'): ReactNode {
  const v = rec[f.name];
  if (v === null || v === undefined || v === '') return <span className="text-slate-400">—</span>;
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
    case 'datetime':
      return formatDate(String(v));
    case 'boolean':
      return v ? 'Yes' : 'No';
    case 'ref': {
      const label = rec._labels?.[f.name];
      if (!label) return <span className="text-slate-400">{String(v).slice(0, 8)}…</span>;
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

export function ResourceList({ resourceKey, basePath, title, subtitle, actions, fixedFilters, hideHeader, createLabel, statusOptions, altView }: { resourceKey: string; basePath: string; title?: string; subtitle?: ReactNode; actions?: ReactNode; fixedFilters?: Record<string, string>; hideHeader?: boolean; createLabel?: string; statusOptions?: readonly string[]; /** Another way to show the records (e.g. the BOQ as in Excel), shown first. */ altView?: { label: string; element: ReactNode } }) {
  const def = RESOURCES[resourceKey];
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const navigate = useNavigate();
  const { state, update } = useListState(def);
  const [viewParams, setViewParams] = useSearchParams();
  const [search, setSearch] = useState(state.q);
  const [showFilters, setShowFilters] = useState(false);
  const params = { page: state.page, pageSize: state.pageSize, sort: state.sort, dir: state.dir, q: state.q, from: state.from, to: state.to, ...Object.fromEntries(Object.entries(state.filters).filter(([, v]) => v)), ...fixedFilters };
  const q = useQuery({ queryKey: ['p', 'list', resourceKey, projectId, params], queryFn: () => api.get<Paged<Rec>>(resourcePath(def, projectId), params), enabled: !def.projectScoped || !!projectId, placeholderData: (prev) => prev });
  const listFields = def.fields.filter((f) => f.list);
  const isLongText = (f: FieldDef) => (f.type === 'text' || f.type === 'textarea' || f.type === 'ref' || f.type === 'select') && !['status', 'result', 'priority', 'severity', 'paymentStatus'].includes(f.name);
  const columns: Column<Rec>[] = listFields.map((f, i) => ({
    key: f.name,
    header: f.label,
    sortable: !!(f.sortable || f.list) && f.type !== 'ref' && f.type !== 'tags',
    align: ['money', 'decimal', 'int', 'percent'].includes(f.type) ? 'right' : 'left',
    hideOnMobile: i > 3,
    truncate: i > 0 && isLongText(f),
    title: i > 0 && isLongText(f) ? (r) => (f.type === 'ref' ? (r._labels?.[f.name] ?? undefined) : r[f.name] ? String(f.type === 'select' ? humanize(String(r[f.name])) : r[f.name]) : undefined) : undefined,
    cell: (r) => (i === 0 ? <span className="font-semibold text-brand-600">{renderValue(f, r, project?.currency, 'list')}</span> : renderValue(f, r, project?.currency, 'list')),
  }));
  const items = q.data?.items;
  const moneyFields = listFields.filter((f) => f.type === 'money');
  const totalsFooter =
    items && items.length > 1 && moneyFields.length ? (
      <tr>
        {listFields.map((f, i) => (
          <td key={f.name} className={cx(f.type === 'money' && 'text-right', i > 3 && 'hidden md:table-cell', i === 0 && 'left-0 z-20')}>
            {i === 0
              ? (q.data?.total ?? 0) > items.length
                ? `Page total · ${items.length}`
                : `Total · ${items.length}`
              : f.type === 'money'
                ? formatMoneyShort(items.reduce((a, r) => a + (Number(r[f.name]) || 0), 0), project?.currency)
                : null}
          </td>
        ))}
      </tr>
    ) : undefined;
  const filterFields = def.fields.filter((f) => (f.filter || f.name === 'status') && !(fixedFilters && f.name in fixedFilters));
  const dateField = def.fields.find((f) => f.name === def.defaultSort?.field && f.type === 'date') ?? def.fields.find((f) => f.type === 'date' && f.list);
  const statusField = filterFields.find((f) => f.name === 'status');
  const statusOpts = (statusOptions ?? def.statusOptions ?? def.manualStatuses ?? (def.workflow ? ['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED', 'CANCELLED'] : statusField?.options ?? [])) as ReadonlyArray<string | { value: string; label: string }>;
  const activeFilters = Object.entries(state.filters).filter(([k, v]) => v && k !== 'status').length + (state.from || state.to ? 1 : 0);
  const canCreate = can(`${def.area}.manage`);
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
              <Button variant="outline" icon={<Download className="h-4 w-4" />} disabled={!q.data?.items.length} onClick={() => downloadCsv(`${def.key}.csv`, listFields.map((f) => ({ key: f.name, label: f.label })), (q.data?.items ?? []).map((r) => Object.fromEntries(listFields.map((f) => [f.name, f.type === 'ref' ? (r._labels?.[f.name] ?? '') : (r[f.name] as string)]))))}>
                CSV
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
      {showAlt ? altView!.element : (
      <Card bodyClassName="p-0">
        {statusField && (
          <div className="flex gap-1 overflow-x-auto border-b border-line px-3" role="tablist" aria-label="Status views">
            {['', ...statusOpts.map((o) => (typeof o === 'string' ? o : o.value))].map((v) => {
              const on = (state.filters.status ?? '') === v;
              const label = v === '' ? 'All' : (statusOpts.find((o) => (typeof o === 'string' ? o : o.value) === v) as string | { label: string } | undefined);
              return (
                <button
                  key={v || 'all'}
                  role="tab"
                  aria-selected={on}
                  onClick={() => update({ status: v })}
                  className={cx('-mb-px whitespace-nowrap border-b-2 px-2.5 py-2.5 text-[13px] transition', on ? 'border-navy-800 font-semibold text-ink' : 'border-transparent text-muted hover:text-ink')}
                >
                  {typeof label === 'string' ? (v === '' ? label : humanize(label)) : label?.label}
                  {on && q.data && <span className="ml-1.5 text-[11.5px] font-medium text-muted">{q.data.total.toLocaleString('en-IN')}</span>}
                </button>
              );
            })}
          </div>
        )}
        <FilterBar>
          <form
            className="relative min-w-[180px] flex-1 sm:max-w-xs"
            onSubmit={(e) => {
              e.preventDefault();
              update({ q: search });
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => search !== state.q && update({ q: search })} placeholder={`Search ${lowerLabel(def.plural)}…`} className="h-9 py-1.5 pl-9" aria-label="Search" />
          </form>
          <Button variant="outline" size="sm" className="sm:hidden" icon={<SlidersHorizontal className="h-4 w-4" />} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
            Filters{activeFilters ? ` · ${activeFilters}` : ''}
          </Button>
          <div className={cx('flex w-full flex-wrap items-center gap-2 sm:contents', !showFilters && 'max-sm:hidden')}>
          {filterFields.filter((f) => f.name !== 'status' || !statusField).map((f) =>
            f.type === 'ref' ? (
              <div key={f.name} className="w-full sm:w-48">
                <RefSelect source={f.ref!} value={state.filters[f.name] || null} placeholder={`All ${lowerLabel(f.label)}`} label={f.label} onChange={(v) => update({ [f.name]: v ?? '' })} />
              </div>
            ) : f.type === 'boolean' ? (
              <Select key={f.name} className="h-9 py-1.5 text-[13px] max-sm:w-full sm:w-40" aria-label={f.label} options={[{ value: 'true', label: `${f.label}: yes` }, { value: 'false', label: `${f.label}: no` }]} placeholder={`${f.label}: any`} value={state.filters[f.name]} onChange={(e) => update({ [f.name]: e.target.value })} />
            ) : (
              <Select key={f.name} className="h-9 py-1.5 text-[13px] max-sm:w-full sm:w-44" aria-label={f.label} options={(f.name === 'status' ? statusOpts : (f.options ?? f.suggestions?.map((x) => ({ value: x, label: x })) ?? [])) as Array<string | { value: string; label: string }>} placeholder={`All ${lowerLabel(f.label)}`} value={state.filters[f.name]} onChange={(e) => update({ [f.name]: e.target.value })} />
            ),
          )}
          {dateField && (
            <div className="flex items-center gap-1 max-sm:w-full">
              <Input type="date" className="h-9 py-1.5 text-[13px] max-sm:flex-1 sm:w-36" aria-label="From date" value={state.from} onChange={(e) => update({ from: e.target.value })} />
              <span className="text-xs text-muted">to</span>
              <Input type="date" className="h-9 py-1.5 text-[13px] max-sm:flex-1 sm:w-36" aria-label="To date" value={state.to} onChange={(e) => update({ to: e.target.value })} />
            </div>
          )}
          </div>
        </FilterBar>
        <DataTable
          caption={def.plural}
          columns={columns}
          rows={q.data?.items}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => q.refetch()}
          onRowClick={(r) => navigate(`${basePath}/${r.id}`)}
          sort={{ field: state.sort, dir: state.dir }}
          onSort={(field) => update({ sort: field, dir: state.sort === field && state.dir === 'asc' ? 'desc' : 'asc' })}
          footer={totalsFooter}
          pagination={q.data ? { page: q.data.page, pageSize: q.data.pageSize, total: q.data.total, onPage: (p) => update({ page: p }), extra: (
            <Select
              className="h-8 w-auto py-1 pr-8 text-xs"
              aria-label="Rows per page"
              options={[...new Set([25, 50, 100, 500, def.pageSize ?? 25])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n} / page` })).concat([{ value: '1000', label: 'Show all' }])}
              value={String(state.pageSize)}
              onChange={(e) => update({ size: e.target.value === String(def.pageSize ?? 25) ? undefined : e.target.value })}
            />
          ) } : undefined}
          empty={{ title: `No ${lowerLabel(def.plural)} found`, description: state.q || Object.values(state.filters).some(Boolean) ? 'Try clearing the filters.' : canCreate ? `Create the first ${lowerLabel(def.label)}${def.projectScoped ? ' for this project' : ''}.` : undefined, action: canCreate ? <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => navigate(`${basePath}/new`)}>New {lowerLabel(def.label)}</Button> : undefined }}
          mobileCard={(r) => (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-navy-800">{renderValue(titleField, r, project?.currency)}</p>
                <p className="mt-0.5 truncate text-xs text-muted">{listFields.slice(1, 3).map((f) => (f.type === 'ref' ? r._labels?.[f.name] : f.type === 'date' ? formatDate(String(r[f.name] ?? '')) : f.type === 'boolean' ? (r[f.name] ? f.label : `Not ${lowerLabel(f.label)}`) : r[f.name] ? humanize(String(r[f.name])) : null)).filter(Boolean).join(' · ')}</p>
              </div>
              <div className="shrink-0 text-right text-sm">
                {moneyFields[0] && r[moneyFields[0].name] != null && <p className="mb-0.5 font-semibold tabular-nums">{formatMoneyShort(String(r[moneyFields[0].name]), project?.currency)}</p>}
                {'status' in r ? <StatusBadge status={String(r.status)} quiet /> : null}
              </div>
            </div>
          )}
        />
      </Card>
      )}
    </>
  );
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
    ...(def.projectScoped ? [{ value: 'comments', label: 'Comments' }, { value: 'attachments', label: 'Attachments' }] : []),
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
            <th className="px-3 py-2 text-left text-xs font-semibold text-muted">#</th>
            {cols.map((c) => (
              <th key={c.name} className={cx('whitespace-nowrap px-3 py-2 text-xs font-semibold text-muted', ['money', 'decimal', 'int', 'percent'].includes(c.type) ? 'text-right' : 'text-left')}>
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
                <td key={c.name} className={cx('px-3 py-2', ['money', 'decimal', 'int', 'percent'].includes(c.type) && 'text-right tabular-nums')}>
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
              Same as {String(source.number ?? 'last')} ({sourceDate})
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
