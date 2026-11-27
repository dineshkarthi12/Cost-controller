import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlarmClock, ArrowRightLeft, Calculator, CheckCircle2, Download, FileText, FolderOpen, Gavel, History, Pencil, Plus, Search, Trash2, Trophy, Upload } from 'lucide-react';
import { TENDER_DOC_CATEGORIES, TENDER_PROJECT_TYPES, TENDER_STATUS, TENDER_STATUS_LABEL, type TenderDocCategory, type TenderProjectType, type TenderStatus } from '@toprock/shared';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fileSize, formatDate, formatDateTime, formatMoney, humanize, todayIso } from '../../lib/format';
import { Badge, Button, Card, Checkbox, ConfirmDialog, DescriptionList, Dialog, EmptyState, ErrorState, Field, Input, KpiCard, LoadingBlock, PermissionDenied, Select, StatusBadge, Tabs, Textarea, cx } from '../../components/ui';
import { DataTable, FilterBar, type Column } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { Page, PageHeader } from '../../components/layout/AppShell';

/* ------------------------------------------------------------------ types */

interface Tender {
  id: string;
  number: string;
  name: string;
  clientId: string | null;
  clientName: string | null;
  clientLabel: string | null;
  location: string | null;
  projectType: TenderProjectType;
  builtUpArea: string | null;
  receivedDate: string | null;
  dueDate: string;
  dueTime: string | null;
  status: TenderStatus;
  estimatorId: string | null;
  estimator: { id: string; name: string } | null;
  workspaceId: string | null;
  workspace: { id: string; code: string; name: string; status: string; contractValue: string } | null;
  convertedAt: string | null;
  submittedAt: string | null;
  submittedValue: string | null;
  decidedAt: string | null;
  outcomeNote: string | null;
  remarks: string | null;
  updatedAt: string;
  documentCount: number;
  daysLeft: number;
  dueAlert: 'OVERDUE' | 'DUE_SOON' | null;
  canOpenWorkspace: boolean;
  boqValue: string | null;
  estimateValue: string | null;
}
interface TenderDoc {
  id: string;
  category: TenderDocCategory;
  docKey: string;
  docNo: string | null;
  title: string;
  revision: string;
  isCurrent: boolean;
  receivedDate: string | null;
  remarks: string | null;
  createdAt: string;
  uploadedBy: { id: string; name: string };
  file: { id: string; originalName: string; mimeType: string; size: number };
}
interface TenderDetail extends Tender {
  documents: TenderDoc[];
  workspaceStats: { boqItems: number; bomItems: number };
  estimateApproval: { needsApproval: boolean; latestVersion: EstVersion | null; approvedVersion: EstVersion | null };
  submittedVersion: { id: string; versionNo: number; label: string | null; grandTotal: string } | null;
  nextStatuses: TenderStatus[];
  history: Array<{ id: string; action: string; summary: string | null; createdAt: string; actorName: string | null }>;
  canManage: boolean;
}
interface EstVersion {
  id: string;
  versionNo: number;
  label: string | null;
  status: string;
  grandTotal: string;
  approvedAt: string | null;
}
interface ListResponse {
  items: Tender[];
  summary: { preparing: number; dueThisWeek: number; overdue: number; submitted: number; won: number; lost: number; winRate: number | null; submittedValue: string; wonValue: string };
  canManage: boolean;
}

const TYPE_OPTIONS = (Object.entries(TENDER_PROJECT_TYPES) as Array<[TenderProjectType, string]>).map(([value, label]) => ({ value, label }));
const DOC_OPTIONS = (Object.entries(TENDER_DOC_CATEGORIES) as Array<[TenderDocCategory, string]>).map(([value, label]) => ({ value, label }));

function DueLabel({ t }: { t: Pick<Tender, 'status' | 'daysLeft' | 'dueDate' | 'dueTime' | 'dueAlert'> }) {
  const date = `${formatDate(t.dueDate)}${t.dueTime ? ` ${t.dueTime}` : ''}`;
  if (t.status !== 'PREPARING') return <span>{date}</span>;
  const text = t.daysLeft < 0 ? `${-t.daysLeft} day(s) overdue` : t.daysLeft === 0 ? 'Due today' : `${t.daysLeft} day(s) left`;
  return (
    <span className="whitespace-nowrap">
      {date}
      <span className={cx('ms-1 block text-xs', t.dueAlert === 'OVERDUE' ? 'font-semibold text-red-600' : t.dueAlert === 'DUE_SOON' ? 'font-semibold text-amber-700' : 'text-muted')}>{text}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ register */

export function TenderRegisterPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState('ALL');
  const [due, setDue] = useState('');
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const params = { status: status === 'ALL' ? undefined : status, due: due || undefined, estimatorId: mine ? 'me' : undefined, q: q.trim() || undefined };
  const list = useQuery({ queryKey: ['tenders', params], queryFn: () => api.get<ListResponse>('/tenders', params), enabled: can('tender.view') });
  if (!can('tender.view')) return <Page><PermissionDenied /></Page>;
  const s = list.data?.summary;

  const columns: Column<Tender>[] = [
    { key: 'number', header: 'Tender', cell: (t) => <span className="font-medium text-brand-700">{t.number}</span> },
    { key: 'name', header: 'Project / client', cell: (t) => <span><span className="font-medium">{t.name}</span><span className="block text-xs text-muted">{t.clientLabel ?? '—'}{t.location ? ` · ${t.location}` : ''}</span></span> },
    { key: 'type', header: 'Type', cell: (t) => TENDER_PROJECT_TYPES[t.projectType] ?? t.projectType, hideOnMobile: true },
    { key: 'due', header: 'Submission due', cell: (t) => <DueLabel t={t} /> },
    { key: 'estimator', header: 'Estimator', cell: (t) => t.estimator?.name ?? <span className="text-muted">Not assigned</span>, hideOnMobile: true },
    { key: 'value', header: 'Estimate / quoted', align: 'right', cell: (t) => (t.submittedValue ? formatMoney(t.submittedValue) : t.estimateValue && Number(t.estimateValue) > 0 ? <span className="text-muted">{formatMoney(t.estimateValue)}</span> : '—'), hideOnMobile: true },
    { key: 'docs', header: 'Docs', align: 'right', cell: (t) => t.documentCount, hideOnMobile: true },
    { key: 'status', header: 'Status', cell: (t) => <StatusBadge status={t.status} label={TENDER_STATUS_LABEL[t.status]} /> },
  ];

  return (
    <Page>
      <PageHeader
        title="Tender register"
        subtitle="Every enquiry and tender: client, submission date, estimator and documents. Each tender has its own estimate workspace for the BOQ, BOM and take-off."
        actions={list.data?.canManage && <Button className="shrink-0 whitespace-nowrap" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New tender</Button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Being prepared" value={s?.preparing ?? '—'} icon={<Calculator className="h-5 w-5" />} sub={s ? `${s.dueThisWeek} due within 7 days` : undefined} />
        <KpiCard label="Overdue" value={s?.overdue ?? '—'} tone={s?.overdue ? 'danger' : 'neutral'} icon={<AlarmClock className="h-5 w-5" />} sub="Past the due date, still preparing" />
        <KpiCard label="Submitted, awaiting result" value={s?.submitted ?? '—'} icon={<Gavel className="h-5 w-5" />} sub={s ? formatMoney(s.submittedValue) : undefined} />
        <KpiCard label="Win rate" value={s?.winRate === null || s?.winRate === undefined ? '—' : `${s.winRate}%`} tone="success" icon={<Trophy className="h-5 w-5" />} sub={s ? `${s.won} won · ${s.lost} lost · ${formatMoney(s.wonValue)} won` : undefined} />
      </div>
      <Card>
        <Tabs value={status} onValueChange={setStatus} tabs={[{ value: 'ALL', label: 'All' }, ...TENDER_STATUS.map((x) => ({ value: x, label: TENDER_STATUS_LABEL[x] }))]} className="mb-3" />
        <FilterBar className="mb-3 border-b-0 p-0">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input aria-label="Search tenders" className="ps-9" placeholder="Search name, number, client, location" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="w-48" aria-label="Due" options={[{ value: '', label: 'Any due date' }, { value: 'week', label: 'Due within 7 days' }, { value: 'overdue', label: 'Overdue' }]} value={due} onChange={(e) => setDue(e.target.value)} />
          <Button variant={mine ? 'primary' : 'outline'} onClick={() => setMine(!mine)}>My tenders</Button>
        </FilterBar>
        <DataTable
          columns={columns}
          rows={list.data?.items}
          rowKey={(t) => t.id}
          loading={list.isLoading}
          error={list.error}
          onRetry={() => void list.refetch()}
          onRowClick={(t) => navigate(`/tenders/${t.id}`)}
          empty={{ title: 'No tenders here', description: list.data?.canManage ? 'Register an enquiry with “New tender”.' : undefined }}
          mobileCard={(t) => (
            <div className="space-y-1">
              <div className="flex items-center justify-between"><span className="font-medium">{t.number} · {t.name}</span><StatusBadge status={t.status} label={TENDER_STATUS_LABEL[t.status]} /></div>
              <p className="text-xs text-muted">{t.clientLabel} · {t.estimator?.name ?? 'No estimator'}</p>
              <DueLabel t={t} />
            </div>
          )}
        />
      </Card>
      {creating && <TenderForm onClose={() => setCreating(false)} onSaved={(t) => navigate(`/tenders/${t.id}`)} />}
    </Page>
  );
}

/* ------------------------------------------------------------------ create / edit */

function TenderForm({ tender, onClose, onSaved }: { tender?: TenderDetail; onClose: () => void; onSaved: (t: Tender) => void }) {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const [f, setF] = useState({
    name: tender?.name ?? '',
    clientId: tender?.clientId ?? '',
    clientName: tender?.clientName ?? '',
    location: tender?.location ?? '',
    projectType: tender?.projectType ?? 'RESIDENTIAL',
    builtUpArea: tender?.builtUpArea ?? '',
    receivedDate: tender?.receivedDate?.slice(0, 10) ?? todayIso(),
    dueDate: tender?.dueDate.slice(0, 10) ?? '',
    dueTime: tender?.dueTime ?? '',
    estimatorId: tender?.estimatorId ?? '',
    remarks: tender?.remarks ?? '',
  });
  const [newClient, setNewClient] = useState(!!tender?.clientName);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name,
        clientId: newClient ? null : f.clientId || null,
        clientName: newClient ? f.clientName || null : null,
        location: f.location || null,
        projectType: f.projectType,
        builtUpArea: f.builtUpArea || null,
        receivedDate: f.receivedDate || null,
        dueDate: f.dueDate,
        dueTime: f.dueTime || null,
        estimatorId: f.estimatorId || null,
        remarks: f.remarks || null,
      };
      return tender ? api.patch<Tender>(`/tenders/${tender.id}`, { ...body, expectedUpdatedAt: tender.updatedAt }) : api.post<Tender>('/tenders', body);
    },
    onSuccess: (t) => {
      toast.success(tender ? 'Tender updated' : `Tender ${t.number} registered with its estimate workspace`);
      void qc.invalidateQueries({ queryKey: ['tenders'] });
      void qc.invalidateQueries({ queryKey: ['tender', t.id] });
      void refresh(); // the new workspace appears in the project switcher
      onSaved(t);
      onClose();
    },
    onError: (e: Error) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(e.message);
    },
  });
  const err = (k: string) => errors[k]?.[0];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={tender ? `Edit ${tender.number}` : 'New tender / enquiry'}
      description={tender ? undefined : 'An estimate workspace (BOQ, BOM, take-off) is created with the tender.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>{tender ? 'Save' : 'Register tender'}</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Project name" htmlFor="t-name" required error={err('name')} className="sm:col-span-2">
          <Input id="t-name" value={f.name} onChange={(e) => set('name')(e.target.value)} placeholder="e.g. Residential block, 4 floors, Vadapalani" />
        </Field>
        <Field label="Client" htmlFor="t-client" required error={err('clientId')} help={newClient ? 'Typed client name (not yet in the parties list)' : undefined}>
          {newClient ? (
            <Input id="t-client" value={f.clientName} onChange={(e) => set('clientName')(e.target.value)} placeholder="Client name" />
          ) : (
            <RefSelect id="t-client" source="clients" value={f.clientId || null} initialLabel={tender?.clientLabel} onChange={(v) => set('clientId')(v ?? '')} />
          )}
          <button type="button" className="mt-1 text-xs text-brand-700 underline" onClick={() => setNewClient(!newClient)}>{newClient ? 'Choose from clients list' : 'Client not in the list? Type the name'}</button>
        </Field>
        <Field label="Location" htmlFor="t-loc">
          <Input id="t-loc" value={f.location} onChange={(e) => set('location')(e.target.value)} />
        </Field>
        <Field label="Type of project" htmlFor="t-type">
          <Select id="t-type" options={TYPE_OPTIONS} value={f.projectType} onChange={(e) => set('projectType')(e.target.value)} />
        </Field>
        <Field label="Built-up area (sqft)" htmlFor="t-area" help="Used for cost per sqft" error={err('builtUpArea')}>
          <Input id="t-area" inputMode="decimal" value={f.builtUpArea} onChange={(e) => set('builtUpArea')(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        <Field label="Enquiry received" htmlFor="t-rec">
          <Input id="t-rec" type="date" value={f.receivedDate} onChange={(e) => set('receivedDate')(e.target.value)} />
        </Field>
        <Field label="Estimator" htmlFor="t-est">
          <RefSelect id="t-est" source="users" value={f.estimatorId || null} initialLabel={tender?.estimator?.name} onChange={(v) => set('estimatorId')(v ?? '')} />
        </Field>
        <Field label="Submission due date" htmlFor="t-due" required error={err('dueDate')}>
          <Input id="t-due" type="date" value={f.dueDate} onChange={(e) => set('dueDate')(e.target.value)} />
        </Field>
        <Field label="Due time (optional)" htmlFor="t-time" error={err('dueTime')}>
          <Input id="t-time" type="time" value={f.dueTime} onChange={(e) => set('dueTime')(e.target.value)} />
        </Field>
        <Field label="Remarks" htmlFor="t-rem" className="sm:col-span-2">
          <Textarea id="t-rem" rows={2} value={f.remarks} onChange={(e) => set('remarks')(e.target.value)} placeholder="EMD, site visit date, pre-bid meeting…" />
        </Field>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ detail */

export function TenderDetailPage() {
  const { id = '' } = useParams();
  const { can, setProjectId, me } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tender', id], queryFn: () => api.get<TenderDetail>(`/tenders/${id}`), enabled: can('tender.view') });
  const [editing, setEditing] = useState(false);
  const [statusTo, setStatusTo] = useState<TenderStatus | null>(null);
  const [converting, setConverting] = useState(false);
  const [uploading, setUploading] = useState<Partial<TenderDoc> | null>(null);
  const [removing, setRemoving] = useState<TenderDoc | null>(null);
  const remove = useMutation({
    mutationFn: (d: TenderDoc) => api.del(`/tenders/${id}/documents/${d.id}`),
    onSuccess: () => {
      toast.success('Document removed');
      setRemoving(null);
      void qc.invalidateQueries({ queryKey: ['tender', id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const groups = useMemo(() => {
    const out = new Map<string, TenderDoc[]>();
    for (const d of q.data?.documents ?? []) out.set(d.docKey, [...(out.get(d.docKey) ?? []), d]);
    return [...out.values()];
  }, [q.data]);

  if (!can('tender.view')) return <Page><PermissionDenied /></Page>;
  if (q.error) return <Page><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Page>;
  if (q.isLoading || !q.data) return <Page><LoadingBlock rows={8} /></Page>;
  const t = q.data;
  const open = t.status === 'PREPARING' || t.status === 'SUBMITTED';
  const openWorkspace = (path: string) => {
    if (!t.workspaceId) return;
    if (!me?.projects.some((p) => p.id === t.workspaceId)) {
      toast.error('You are not a member of this estimate workspace. Ask the estimator or an administrator to add you.');
      return;
    }
    setProjectId(t.workspaceId);
    navigate(path);
  };

  return (
    <Page>
      <PageHeader
        breadcrumbs={[{ label: 'Tender register', to: '/tenders' }, { label: t.number }]}
        title={<span className="flex flex-wrap items-center gap-2">{t.number} · {t.name} <StatusBadge status={t.status} label={TENDER_STATUS_LABEL[t.status]} /></span>}
        subtitle={`${t.clientLabel ?? 'Client not set'}${t.location ? ` · ${t.location}` : ''}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {t.canOpenWorkspace && <Button variant="outline" icon={<FolderOpen className="h-4 w-4" />} onClick={() => openWorkspace('/boq')}>Open estimate (BOQ)</Button>}
            {t.canManage && open && <Button variant="outline" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)}>Edit</Button>}
            {t.status === 'WON' && !t.convertedAt && can('project.manage') && <Button icon={<ArrowRightLeft className="h-4 w-4" />} onClick={() => setConverting(true)}>Convert to project</Button>}
            {t.canManage && !t.convertedAt && t.nextStatuses.map((s) => (
              <Button key={s} variant={s === 'WON' || s === 'SUBMITTED' ? 'primary' : 'outline'} onClick={() => setStatusTo(s)}>
                {s === 'SUBMITTED' && t.status === 'PREPARING' ? 'Mark submitted' : s === 'PREPARING' || (s === 'SUBMITTED' && t.status !== 'PREPARING') ? `Reopen as ${TENDER_STATUS_LABEL[s].toLowerCase()}` : `Mark ${TENDER_STATUS_LABEL[s].toLowerCase()}`}
              </Button>
            ))}
          </div>
        }
      />

      {t.convertedAt && t.workspace && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <span><CheckCircle2 className="me-1 inline h-4 w-4" />Won and handed over: now project <strong>{t.workspace.code}</strong> ({humanize(t.workspace.status)}), contract value {formatMoney(t.workspace.contractValue)}, since {formatDate(t.convertedAt)}.</span>
          {t.canOpenWorkspace && <div className="flex gap-2">{can('budget.view') && <Button size="sm" variant="outline" onClick={() => openWorkspace('/budget')}>Budget</Button>}{can('project.view') && <Button size="sm" variant="outline" onClick={() => navigate(`/projects/${t.workspaceId}`)}>Open project</Button>}</div>}
        </div>
      )}
      {t.status === 'WON' && !t.convertedAt && (
        <p className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"><Trophy className="me-1 inline h-4 w-4" />Tender won. {can('project.manage') ? 'Convert it into a project: the BOQ, BOM, take-off, rate analysis and documents carry over, and the budget is built from the estimate.' : 'A project manager or director converts it into a project.'}</p>
      )}
      {t.dueAlert && (
        <p className={cx('mb-4 rounded-lg border px-3 py-2 text-sm', t.dueAlert === 'OVERDUE' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900')}>
          <AlarmClock className="me-1 inline h-4 w-4" />
          {t.dueAlert === 'OVERDUE' ? `Submission was due ${formatDate(t.dueDate)} — ${-t.daysLeft} day(s) ago. Mark it submitted, or cancelled if it will not be bid.` : t.daysLeft === 0 ? `Submission is due today${t.dueTime ? ` at ${t.dueTime}` : ''}.` : `Submission is due in ${t.daysLeft} day(s), on ${formatDate(t.dueDate)}${t.dueTime ? ` at ${t.dueTime}` : ''}.`}
        </p>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Submission due" value={formatDate(t.dueDate)} icon={<AlarmClock className="h-5 w-5" />} tone={t.dueAlert === 'OVERDUE' ? 'danger' : t.dueAlert ? 'warning' : 'neutral'} sub={t.status === 'PREPARING' ? (t.daysLeft < 0 ? `${-t.daysLeft} day(s) overdue` : `${t.daysLeft} day(s) left`) : t.submittedAt ? `Submitted ${formatDate(t.submittedAt)}` : undefined} />
        {t.convertedAt && t.workspace ? (
          <KpiCard label="Contract value" value={formatMoney(t.workspace.contractValue)} icon={<Calculator className="h-5 w-5" />} tone="success" sub={`Project ${t.workspace.code} · ${t.workspaceStats.boqItems} BOQ item(s)`} />
        ) : (
          <KpiCard label="Estimate (with markups)" value={t.estimateValue ? formatMoney(t.estimateValue) : '—'} icon={<Calculator className="h-5 w-5" />} sub={`Direct ${t.boqValue ? formatMoney(t.boqValue) : '—'} · ${t.workspaceStats.boqItems} BOQ item(s)`} />
        )}
        <KpiCard label="Quoted value" value={t.submittedValue ? formatMoney(t.submittedValue) : '—'} icon={<Gavel className="h-5 w-5" />} tone={t.status === 'WON' ? 'success' : 'primary'} sub={t.builtUpArea && t.submittedValue ? `${formatMoney(String(Number(t.submittedValue) / Number(t.builtUpArea)))} / sqft` : undefined} />
        <KpiCard label="Documents" value={t.documentCount} icon={<FileText className="h-5 w-5" />} sub={`${t.documents.length} upload(s) incl. old revisions`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {(t.estimateApproval.latestVersion || t.estimateApproval.needsApproval || t.submittedVersion) && (
            <Card title="Estimate approval" subtitle="Estimator → estimation head → project director. The tender goes out at the approved estimate.">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="space-y-1">
                  {t.submittedVersion ? (
                    <p>Submitted at <strong>v{t.submittedVersion.versionNo}</strong>{t.submittedVersion.label ? ` (${t.submittedVersion.label})` : ''}: {formatMoney(t.submittedVersion.grandTotal)}</p>
                  ) : t.estimateApproval.approvedVersion ? (
                    <p className="text-emerald-700"><CheckCircle2 className="me-1 inline h-4 w-4" />Approved: v{t.estimateApproval.approvedVersion.versionNo} — {formatMoney(t.estimateApproval.approvedVersion.grandTotal)}. Ready to submit.</p>
                  ) : (
                    <p className="text-amber-800"><AlarmClock className="me-1 inline h-4 w-4" />No approved estimate yet{t.estimateApproval.needsApproval ? ': needed before the tender is submitted' : ''}.</p>
                  )}
                  {t.estimateApproval.latestVersion && t.estimateApproval.latestVersion.id !== t.estimateApproval.approvedVersion?.id && (
                    <p className="text-muted">Latest: v{t.estimateApproval.latestVersion.versionNo} <StatusBadge status={t.estimateApproval.latestVersion.status} label={humanize(t.estimateApproval.latestVersion.status)} /> {formatMoney(t.estimateApproval.latestVersion.grandTotal)}</p>
                  )}
                </div>
                {t.canOpenWorkspace && <Button size="sm" variant="outline" onClick={() => openWorkspace('/estimate/versions')}>Estimate versions</Button>}
              </div>
            </Card>
          )}
          <Card title="Tender details">
            <DescriptionList
              items={[
                { label: 'Client', value: t.clientLabel ?? '—' },
                { label: 'Type of project', value: TENDER_PROJECT_TYPES[t.projectType] ?? t.projectType },
                { label: 'Built-up area', value: t.builtUpArea ? `${Number(t.builtUpArea).toLocaleString('en-IN')} sqft` : '—' },
                { label: 'Estimator', value: t.estimator?.name ?? 'Not assigned' },
                { label: 'Enquiry received', value: formatDate(t.receivedDate) },
                { label: 'Due', value: `${formatDate(t.dueDate)}${t.dueTime ? ` ${t.dueTime}` : ''}` },
                { label: 'Estimate workspace', value: t.workspace ? `${t.workspace.code} (${t.workspace.status === 'TENDER' ? 'tender' : t.workspace.status.toLowerCase()})` : '—' },
                { label: 'Result date', value: formatDate(t.decidedAt) },
                { label: 'Outcome note', value: t.outcomeNote ?? '—' },
                { label: 'Remarks', value: t.remarks ?? '—', span: 3 },
              ]}
            />
            {t.canOpenWorkspace && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                <Button size="sm" variant="outline" onClick={() => openWorkspace('/boq')}>BOQ</Button>
                <Button size="sm" variant="outline" onClick={() => openWorkspace('/boq/bom')}>BOM</Button>
                <Button size="sm" variant="outline" onClick={() => openWorkspace('/takeoff')}>Quantity takeoff</Button>
                <Button size="sm" variant="outline" onClick={() => openWorkspace('/boq/rate-analysis')}>Rate analysis</Button>
                <Button size="sm" variant="outline" onClick={() => openWorkspace('/estimate')}>Estimate</Button>
              </div>
            )}
          </Card>

          <Card
            title="Tender documents"
            subtitle="Drawings, specifications and the client BOQ. A new upload of the same document number becomes the next revision; older revisions stay below it."
            actions={t.canManage && open && <Button size="sm" icon={<Upload className="h-4 w-4" />} onClick={() => setUploading({})}>Upload</Button>}
          >
            {!groups.length ? (
              <EmptyState title="No documents yet" description={t.canManage && open ? 'Upload drawings, specifications and the client BOQ (PDF, Excel, Word, DWG or images).' : undefined} />
            ) : (
              <ul className="divide-y divide-line">
                {groups.map((revs) => {
                  const cur = revs.find((r) => r.isCurrent) ?? revs[0];
                  return (
                    <li key={cur.docKey} className="py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">
                            {cur.docNo && <span className="me-1 text-muted">{cur.docNo}</span>}
                            {cur.title} <Badge tone="success">{cur.revision}</Badge> <Badge>{TENDER_DOC_CATEGORIES[cur.category]}</Badge>
                          </p>
                          <p className="text-xs text-muted">{cur.file.originalName} · {fileSize(cur.file.size)} · {cur.uploadedBy.name}, {formatDateTime(cur.createdAt)}{cur.remarks ? ` · ${cur.remarks}` : ''}</p>
                        </div>
                        <div className="flex gap-1">
                          <a className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs hover:bg-slate-50" href={api.url(`/tenders/${t.id}/documents/${cur.id}/file`, { download: 1 })}><Download className="h-3.5 w-3.5" />Download</a>
                          {t.canManage && open && <Button size="sm" variant="outline" icon={<Upload className="h-3.5 w-3.5" />} onClick={() => setUploading({ category: cur.category, docNo: cur.docNo, title: cur.title })}>New revision</Button>}
                          {t.canManage && open && <Button size="sm" variant="ghost" className="text-red-600" aria-label={`Remove ${cur.title} ${cur.revision}`} onClick={() => setRemoving(cur)}><Trash2 className="h-4 w-4" /></Button>}
                        </div>
                      </div>
                      {revs.length > 1 && (
                        <details className="mt-1 text-xs">
                          <summary className="cursor-pointer text-muted">{revs.length - 1} earlier revision(s)</summary>
                          <ul className="mt-1 space-y-1 ps-3">
                            {revs.filter((r) => r.id !== cur.id).map((r) => (
                              <li key={r.id} className="flex flex-wrap items-center gap-2">
                                <Badge>{r.revision}</Badge>
                                <span className="text-muted">{r.file.originalName} · {formatDate(r.createdAt)} · {r.uploadedBy.name}</span>
                                <a className="text-brand-700 underline" href={api.url(`/tenders/${t.id}/documents/${r.id}/file`, { download: 1 })}>Download</a>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <Card title={<span className="flex items-center gap-2"><History className="h-4 w-4" />History</span>}>
          <ul className="space-y-3 text-sm">
            {t.history.map((h) => (
              <li key={h.id}>
                <p>{h.summary ?? h.action}</p>
                <p className="text-xs text-muted">{h.actorName ?? 'System'} · {formatDateTime(h.createdAt)}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {editing && <TenderForm tender={t} onClose={() => setEditing(false)} onSaved={() => undefined} />}
      {statusTo && <StatusDialog tender={t} to={statusTo} onClose={() => setStatusTo(null)} />}
      {converting && <ConvertDialog tender={t} onClose={() => setConverting(false)} />}
      {uploading && <UploadDialog tenderId={t.id} preset={uploading} onClose={() => setUploading(null)} />}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Remove this upload?" message={removing ? `${removing.title} ${removing.revision} will be removed. The previous revision, if any, becomes current again.` : ''} tone="danger" confirmLabel="Remove" loading={remove.isPending} onConfirm={() => removing && remove.mutate(removing)} />
    </Page>
  );
}

function StatusDialog({ tender, to, onClose }: { tender: TenderDetail; to: TenderStatus; onClose: () => void }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(tender.submittedValue ?? (tender.estimateValue && Number(tender.estimateValue) > 0 ? tender.estimateValue : ''));
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState(to === 'SUBMITTED' || to === 'PREPARING' ? (tender.outcomeNote ?? '') : '');
  const needsNote = to === 'LOST' || to === 'CANCELLED';
  const save = useMutation({
    mutationFn: () => api.post<Tender>(`/tenders/${tender.id}/status`, { status: to, submittedValue: to === 'SUBMITTED' ? value || null : undefined, submittedAt: to === 'SUBMITTED' ? date : undefined, decidedAt: to === 'WON' || to === 'LOST' ? date : undefined, outcomeNote: note.trim() || null }),
    onSuccess: () => {
      toast.success(`Tender marked ${TENDER_STATUS_LABEL[to].toLowerCase()}`);
      void qc.invalidateQueries({ queryKey: ['tender', tender.id] });
      void qc.invalidateQueries({ queryKey: ['tenders'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${tender.number}: mark ${TENDER_STATUS_LABEL[to].toLowerCase()}`}
      description={to === 'WON' ? 'Converting the estimate into a live project comes in the handover step.' : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button icon={<CheckCircle2 className="h-4 w-4" />} loading={save.isPending} disabled={needsNote && !note.trim()} onClick={() => save.mutate()}>Confirm</Button>
        </>
      }
    >
      <div className="space-y-3">
        {to === 'SUBMITTED' && (
          <>
            <Field label="Quoted (submitted) value" htmlFor="s-val" required help={tender.estimateValue && Number(tender.estimateValue) > 0 ? `Estimate total: ${formatMoney(tender.estimateValue)} (direct ${formatMoney(tender.boqValue ?? '0')}). The estimate is saved as a version when submitted.` : undefined}>
              <Input id="s-val" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} />
            </Field>
            {tender.status === 'PREPARING' && (
              <Field label="Submitted on" htmlFor="s-date">
                <Input id="s-date" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
              </Field>
            )}
          </>
        )}
        {(to === 'WON' || to === 'LOST') && (
          <Field label="Result received on" htmlFor="s-dec">
            <Input id="s-dec" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        <Field label={to === 'LOST' ? 'Why was it lost? (L1 price, competitor, scope…)' : to === 'CANCELLED' ? 'Why cancelled / not bid?' : 'Note (optional)'} htmlFor="s-note" required={needsNote}>
          <Textarea id="s-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function UploadDialog({ tenderId, preset, onClose }: { tenderId: string; preset: Partial<TenderDoc>; onClose: () => void }) {
  const qc = useQueryClient();
  const [category, setCategory] = useState<string>(preset.category ?? 'DRAWING');
  const [docNo, setDocNo] = useState(preset.docNo ?? '');
  const [title, setTitle] = useState(preset.title ?? '');
  const [revision, setRevision] = useState('');
  const [received, setReceived] = useState(todayIso());
  const [remarks, setRemarks] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.set('category', category);
      if (docNo.trim()) fd.set('docNo', docNo.trim());
      fd.set('title', title.trim() || file?.name.replace(/\.[^.]+$/, '') || 'Document');
      if (revision.trim()) fd.set('revision', revision.trim());
      fd.set('receivedDate', received);
      if (remarks.trim()) fd.set('remarks', remarks.trim());
      fd.set('file', file!);
      return api.upload<TenderDoc>(`/tenders/${tenderId}/documents`, fd);
    },
    onSuccess: (d) => {
      toast.success(`${d.title} uploaded as ${d.revision}`);
      void qc.invalidateQueries({ queryKey: ['tender', tenderId] });
      void qc.invalidateQueries({ queryKey: ['tenders'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={preset.title ? `New revision: ${preset.title}` : 'Upload tender document'}
      description="Same document number (or title) → next revision (R0, R1, R2…). Leave revision empty to number it automatically."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button icon={<Upload className="h-4 w-4" />} loading={save.isPending} disabled={!file} onClick={() => save.mutate()}>Upload</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="File" htmlFor="u-file" required className="sm:col-span-2" help="PDF, Excel, Word, DWG or images">
          <Input id="u-file" type="file" accept=".pdf,.xlsx,.docx,.dwg,.csv,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Category" htmlFor="u-cat">
          <Select id="u-cat" options={DOC_OPTIONS} value={category} onChange={(e) => setCategory(e.target.value)} />
        </Field>
        <Field label="Document / drawing no." htmlFor="u-no">
          <Input id="u-no" value={docNo} onChange={(e) => setDocNo(e.target.value)} placeholder="A-101" />
        </Field>
        <Field label="Title" htmlFor="u-title" className="sm:col-span-2">
          <Input id="u-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ground floor plan" />
        </Field>
        <Field label="Revision (optional)" htmlFor="u-rev">
          <Input id="u-rev" value={revision} onChange={(e) => setRevision(e.target.value)} placeholder="Auto" />
        </Field>
        <Field label="Received on" htmlFor="u-rec">
          <Input id="u-rec" type="date" value={received} max={todayIso()} onChange={(e) => setReceived(e.target.value)} />
        </Field>
        <Field label="Remarks" htmlFor="u-rem" className="sm:col-span-2">
          <Input id="u-rem" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Addendum 2 — revised column sizes" />
        </Field>
      </div>
    </Dialog>
  );
}

interface ConvertPreview {
  source: string;
  quoted: string | null;
  contractValue: string;
  budget: string;
  margin: string;
  marginPct: string | null;
  items: number;
  notInEstimate: string[];
}

/** Won tender → project: contract rates from the submitted estimate (less any negotiated discount), budget from the estimate. */
function ConvertDialog({ tender, onClose }: { tender: TenderDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { refresh, setProjectId } = useAuth();
  const [f, setF] = useState({ code: '', name: tender.name, status: 'PLANNING', startDate: '', plannedCompletionDate: '', projectManagerId: '', discount: '', createBudget: true });
  const discountPct = f.discount ? String(Number(f.discount) / 100) : '0';
  const preview = useQuery({ queryKey: ['tender-convert', tender.id, discountPct], queryFn: () => api.get<ConvertPreview>(`/tenders/${tender.id}/convert-preview`, { discountPct }) });
  const convert = useMutation({
    mutationFn: () => api.post<{ projectId: string; code: string; contractValue: string }>(`/tenders/${tender.id}/convert`, { code: f.code, name: f.name, status: f.status, startDate: f.startDate || null, plannedCompletionDate: f.plannedCompletionDate || null, projectManagerId: f.projectManagerId || null, discountPct, createBudget: f.createBudget }),
    onSuccess: async (r) => {
      toast.success(`Project ${r.code} created: contract ${formatMoney(r.contractValue)}`);
      void qc.invalidateQueries({ queryKey: ['tender', tender.id] });
      void qc.invalidateQueries({ queryKey: ['tenders'] });
      await refresh();
      setProjectId(r.projectId);
      navigate(f.createBudget ? '/budget' : `/projects/${r.projectId}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const p = preview.data;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Convert ${tender.number} into a project`}
      description="The estimate workspace becomes the project: BOQ, BOM, take-off, rate analysis, versions and tender documents stay. BOQ rates become contract rates; the estimated cost rates are kept for the budget."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!/^[A-Z0-9-]{2,12}$/.test(f.code)} loading={convert.isPending} onClick={() => convert.mutate()}>Convert</Button></>}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Project code" htmlFor="cv-code" required help="2–12 capital letters, digits or dashes; used in document numbers"><Input id="cv-code" value={f.code} maxLength={12} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
        <Field label="Status" htmlFor="cv-st"><Select id="cv-st" options={[{ value: 'PLANNING', label: 'Planning (mobilising)' }, { value: 'ACTIVE', label: 'Active' }]} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} /></Field>
        <Field label="Project name" htmlFor="cv-name" className="sm:col-span-2"><Input id="cv-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Project manager" htmlFor="cv-pm"><RefSelect id="cv-pm" source="users" value={f.projectManagerId || null} onChange={(v) => setF({ ...f, projectManagerId: v ?? '' })} /></Field>
        <Field label="Negotiated discount %" htmlFor="cv-d" help="On the quoted rates, if agreed with the client"><Input id="cv-d" inputMode="decimal" value={f.discount} placeholder="0" onChange={(e) => setF({ ...f, discount: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
        <Field label="Start date" htmlFor="cv-s"><Input id="cv-s" type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        <Field label="Planned completion" htmlFor="cv-e"><Input id="cv-e" type="date" value={f.plannedCompletionDate} onChange={(e) => setF({ ...f, plannedCompletionDate: e.target.value })} /></Field>
      </div>
      <div className="mt-4 rounded-lg border border-line bg-slate-50 p-3 text-sm">
        {!p ? <LoadingBlock rows={2} /> : (
          <>
            <p className="mb-2 text-xs text-muted">Priced from {p.source}{p.quoted ? ` · quoted ${formatMoney(p.quoted)}` : ''} · {p.items} BOQ item(s)</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><p className="text-xs text-muted">Contract value</p><p className="font-semibold">{formatMoney(p.contractValue)}</p></div>
              <div><p className="text-xs text-muted">Budget (estimated cost)</p><p className="font-semibold">{formatMoney(p.budget)}</p></div>
              <div><p className="text-xs text-muted">Margin</p><p className={cx('font-semibold', Number(p.margin) < 0 && 'text-red-700')}>{formatMoney(p.margin)}{p.marginPct ? ` (${(Number(p.marginPct) * 100).toFixed(1)}%)` : ''}</p></div>
            </div>
            {p.notInEstimate.length > 0 && <p className="mt-2 text-xs text-amber-800">Not in that estimate, so left out of the contract BOQ (made inactive): {p.notInEstimate.join(', ')}</p>}
          </>
        )}
      </div>
      <div className="mt-3"><Checkbox label="Build the original budget from the estimate (cost per cost code, contingency, overhead)" checked={f.createBudget} onChange={(e) => setF({ ...f, createBudget: e.target.checked })} /></div>
    </Dialog>
  );
}
