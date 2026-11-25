/**
 * PO validation: the QS queue of purchase orders approved by the procurement manager, and on each PO the
 * approval stages, each line against what was approved on its MR / PR, the value check and the split by MR.
 * The QS validates the PO (it goes on to management) or sends it back saying what is missing.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, CircleDashed, CornerUpLeft, Clock, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate, formatDateTime, formatMoney, formatQty, formatMoneyShort } from '../../lib/format';
import { Badge, Button, Card, LoadingBlock, ErrorState, StatusBadge, TabPanel, Tabs, Textarea, cx } from '../../components/ui';
import { DataTable } from '../../components/data/DataTable';
import { Page, PageHeader } from '../../components/layout/AppShell';
import { approveBlockedReason, type MatchResult } from '../../components/record/MatchCheck';

type LineStatus = 'MATCH' | 'PART' | 'MORE' | 'NO_MR' | 'UNIT';
type Counts = Record<LineStatus, number>;

interface QueueRow {
  requestId: string;
  poId: string;
  projectId: string;
  project: { code: string; name: string };
  number: string;
  orderDate: string;
  supplierName: string;
  netAmount: string;
  total: string;
  deliveryAddress: string | null;
  receivedPct: string;
  stepName: string | null;
  stage: string | null;
  atQsStep: boolean;
  submittedAt: string;
  submittedBy: string | null;
  overdue: boolean;
  lineCount: number;
  counts: Counts;
  attention: number;
  canAct: boolean;
}

interface Stage {
  key: string;
  label: string;
  stepName?: string;
  state: 'done' | 'current' | 'waiting' | 'returned' | 'rejected';
  by: string | null;
  at: string | null;
  comment: string | null;
}

interface QsLine {
  lineId: string;
  lineNo: number;
  description: string;
  unit: string;
  mr: { id: string; number: string } | null;
  pr: { id: string; number: string } | null;
  mrQty: string | null;
  approvedQty: string | null;
  otherPoQty: string;
  otherPos: string[];
  balanceQty: string | null;
  poQty: string;
  status: LineStatus;
  note: string;
}

export interface PoValidationData {
  po: { id: string; number: string; status: string; orderDate: string; deliveryAddress: string | null; netAmount: string; total: string; supplier: { name: string; code: string }; project: { code: string; name: string }; createdBy: string; createdAt: string };
  stages: Stage[];
  request: { id: string; status: string; currentStepName: string | null; atQsStep: boolean; canAct: boolean; sentBack: { action: string; by: string | null; at: string; comment: string | null } | null } | null;
  lines: QsLine[];
  counts: Counts;
  attention: number;
  value: { ordered: string; total: string; received: string; invoiced: string; receivedPct: string };
  split: Array<{ lineNo: number; project: string; mr: { id: string; number: string } | null; pr: { id: string; number: string } | null; description: string; unit: string; qty: string; received: string; balance: string }>;
}

const LINE_BADGE: Record<LineStatus, { tone: 'success' | 'info' | 'warning' | 'danger'; label: string }> = {
  MATCH: { tone: 'success', label: 'Matches' },
  PART: { tone: 'info', label: 'Part of approved' },
  MORE: { tone: 'danger', label: 'More than approved' },
  NO_MR: { tone: 'warning', label: 'Not from an MR' },
  UNIT: { tone: 'warning', label: 'Unit differs' },
};

function LineCheckBadge({ counts, attention, lineCount }: { counts: Counts; attention: number; lineCount: number }) {
  if (!lineCount) return <span className="text-muted">—</span>;
  if (!attention) return <Badge tone="success"><CheckCircle2 className="h-3 w-3" />{counts.PART ? `${lineCount} lines in approved qty` : 'All lines match'}</Badge>;
  return <Badge tone="danger"><AlertTriangle className="h-3 w-3" />{attention} of {lineCount} to check</Badge>;
}

function StageBadge({ row }: { row: Pick<QueueRow, 'atQsStep' | 'stage'> }) {
  return row.atQsStep ? <Badge tone="warning">With QS for validation</Badge> : <Badge tone="neutral">{row.stage ? `With ${row.stage}` : 'Pending'}</Badge>;
}

/** Queue page: POs waiting for QS validation (and every pending PO with the step it is at). */
export function PoValidationPage() {
  const [tab, setTab] = useState<'qs' | 'all'>('qs');
  const { me, projectId, setProjectId } = useAuth();
  const navigate = useNavigate();
  const qs = useQuery({ queryKey: ['po-validation', 'qs'], queryFn: () => api.get<QueueRow[]>('/approvals/po-validation') });
  const all = useQuery({ queryKey: ['po-validation', 'all'], queryFn: () => api.get<QueueRow[]>('/approvals/po-validation', { scope: 'all' }), enabled: tab === 'all' });
  const q = tab === 'qs' ? qs : all;
  const open = (r: QueueRow) => {
    if (r.projectId !== projectId && me?.projects.some((p) => p.id === r.projectId)) setProjectId(r.projectId);
    navigate(`/procurement/po/${r.poId}`);
  };
  return (
    <Page>
      <PageHeader
        title="PO validation"
        subtitle="Approved by the procurement manager and now with QS. Open one to compare what was approved on each MR / PR line with what the PO orders, then validate it — or send it back saying what is missing."
      />
      <Card bodyClassName="p-0">
        <Tabs value={tab} onValueChange={(v) => setTab(v as 'qs' | 'all')} tabs={[{ value: 'qs', label: 'With QS for validation', count: qs.data?.length }, { value: 'all', label: 'All pending POs' }]} className="px-4 pt-1">
          <TabPanel value={tab} className="py-3">
            <DataTable
              rows={q.data}
              loading={q.isLoading}
              error={q.error}
              onRetry={() => q.refetch()}
              rowKey={(r) => r.requestId}
              onRowClick={open}
              empty={tab === 'qs' ? { title: 'No PO waiting for QS validation', description: 'POs come here once the procurement manager approves them.' } : { title: 'No PO pending approval' }}
              mobileCard={(r) => (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-medium text-navy-800">{r.number}</span>
                    <span className="text-sm font-semibold tabular-nums">{formatMoney(r.total)}</span>
                  </div>
                  <p className="text-sm">{r.supplierName}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    {r.project.code} · {formatDate(r.orderDate)}
                    <StageBadge row={r} />
                    <LineCheckBadge counts={r.counts} attention={r.attention} lineCount={r.lineCount} />
                  </div>
                </div>
              )}
              columns={[
                { key: 'no', header: 'PO no.', cell: (r) => <span className="whitespace-nowrap font-mono text-xs font-medium text-navy-800">{r.number}</span> },
                { key: 'date', header: 'Date', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.orderDate)}</span> },
                { key: 'vendor', header: 'Vendor', cell: (r) => r.supplierName },
                { key: 'project', header: 'Project', cell: (r) => <span className="font-mono text-xs" title={r.project.name}>{r.project.code}</span> },
                { key: 'total', header: 'Total', align: 'right', cell: (r) => <span className="tabular-nums">{formatMoneyShort(r.total)}</span> },
                { key: 'deliver', header: 'Deliver to', hideOnMobile: true, cell: (r) => <span className="line-clamp-1 max-w-[14rem] text-xs" title={r.deliveryAddress ?? ''}>{r.deliveryAddress || '—'}</span> },
                { key: 'received', header: 'Received', align: 'right', hideOnMobile: true, cell: (r) => <span className="tabular-nums">{Number(r.receivedPct).toLocaleString('en-IN')}%</span> },
                { key: 'lines', header: 'Line check', cell: (r) => <LineCheckBadge counts={r.counts} attention={r.attention} lineCount={r.lineCount} /> },
                { key: 'status', header: 'Status', cell: (r) => <span className="flex items-center gap-1"><StageBadge row={r} />{r.overdue && <Badge tone="danger">Overdue</Badge>}</span> },
              ]}
            />
          </TabPanel>
        </Tabs>
      </Card>
    </Page>
  );
}

const STAGE_STYLE: Record<Stage['state'], { box: string; icon: React.ReactNode; text: string }> = {
  done: { box: 'border-emerald-200 bg-emerald-50/60', icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />, text: '' },
  current: { box: 'border-amber-300 bg-amber-50 ring-1 ring-amber-200', icon: <Clock className="h-3.5 w-3.5 text-amber-600" />, text: 'waiting' },
  waiting: { box: 'border-line bg-slate-50 text-muted', icon: <CircleDashed className="h-3.5 w-3.5 text-slate-400" />, text: 'not yet' },
  returned: { box: 'border-amber-300 bg-amber-50', icon: <CornerUpLeft className="h-3.5 w-3.5 text-amber-700" />, text: 'sent back' },
  rejected: { box: 'border-red-200 bg-red-50', icon: <XCircle className="h-3.5 w-3.5 text-red-600" />, text: 'rejected' },
};

function Stages({ stages }: { stages: Stage[] }) {
  return (
    <ol className="flex flex-wrap gap-2" aria-label="Approval stages">
      {stages.map((s) => {
        const st = STAGE_STYLE[s.state];
        return (
          <li key={s.key} title={s.stepName} className={cx('min-w-[8.5rem] rounded-lg border px-3 py-2', st.box)}>
            <p className="flex items-center gap-1.5 text-sm font-medium">
              {st.icon}
              {s.label}
            </p>
            <p className="text-xs text-muted">{s.by ? `${s.by} · ${formatDateTime(s.at)}` : st.text}</p>
          </li>
        );
      })}
    </ol>
  );
}

export function usePoValidation(projectId: string, poId: string) {
  return useQuery({ queryKey: ['p', 'po-validation', poId], queryFn: () => api.get<PoValidationData>(`/projects/${projectId}/procurement/po/${poId}/validation`), enabled: !!projectId && !!poId });
}

/** QS line check table with the Validate / Send back bar when the user can act at the QS step. */
function QsLines({ d, onChanged, withActions }: { d: PoValidationData; onChanged: () => void; withActions: boolean }) {
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const canValidate = withActions && !!d.request?.canAct && d.request.atQsStep;
  const detail = useQuery({ queryKey: ['approvals', 'detail', d.request?.id], queryFn: () => api.get<{ match: MatchResult | null }>(`/approvals/${d.request!.id}`), enabled: canValidate });
  const act = useMutation({
    mutationFn: (action: 'approve' | 'return') => api.post(`/approvals/${d.request!.id}/${action}`, { comment: comment.trim() || undefined }),
    onSuccess: (_r, action) => {
      toast.success(action === 'approve' ? 'Validated — sent to management for approval' : 'Sent back to procurement');
      setComment('');
      void qc.invalidateQueries({ queryKey: ['p'] });
      void qc.invalidateQueries({ queryKey: ['po-validation'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const needReason = d.attention > 0 && comment.trim().length < 5;
  const hold = needReason ? `${d.attention} line${d.attention > 1 ? 's differ' : ' differs'} from what was approved: say why it is right (at least 5 characters), or send it back.` : approveBlockedReason(detail.data?.match, comment);
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted">
            <tr className="text-left">
              <th className="px-3 py-2">MR / PR</th>
              <th className="px-3 py-2">Item</th>
              <th className="px-3 py-2 text-right">Approved for PO</th>
              <th className="px-3 py-2 text-right">On other POs</th>
              <th className="px-3 py-2 text-right">On this PO</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.lineId} className="border-t border-line align-top">
                <td className="px-3 py-2 font-mono text-xs">
                  {l.mr ? <Link className="hover:underline" to={`/procurement/mr/${l.mr.id}`}>{l.mr.number}</Link> : '—'}
                  {l.pr && (
                    <span className="block text-muted">
                      <Link className="hover:underline" to={`/procurement/pr/${l.pr.id}`}>{l.pr.number}</Link>
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className="font-medium uppercase text-navy-800">{l.description}</span>
                  <span className="block text-xs text-muted">
                    {l.unit}
                    {l.mrQty !== null && l.mrQty !== l.approvedQty ? ` · MR qty ${formatQty(l.mrQty)}` : ''}
                  </span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{l.approvedQty !== null ? formatQty(l.approvedQty) : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums" title={l.otherPos.join(', ')}>{Number(l.otherPoQty) ? formatQty(l.otherPoQty) : '—'}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatQty(l.poQty)}</td>
                <td className="px-3 py-2">
                  <span title={l.note}>
                    <Badge tone={LINE_BADGE[l.status].tone}>{LINE_BADGE[l.status].label}</Badge>
                  </span>
                  {l.status !== 'MATCH' && <span className="mt-0.5 block text-xs text-muted">{l.note}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canValidate && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
          <Textarea aria-label="QS comment" placeholder={d.attention ? 'Why this PO is right although it differs, or what is missing (required to send back)' : 'Comment (required to send back: say what is missing)'} value={comment} onChange={(e) => setComment(e.target.value)} />
          {hold && (
            <p className="flex items-start gap-1.5 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {hold}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" icon={<CornerUpLeft className="h-4 w-4" />} disabled={!comment.trim()} loading={act.isPending && act.variables === 'return'} onClick={() => act.mutate('return')}>
              Send back
            </Button>
            <Button icon={<CheckCircle2 className="h-4 w-4" />} disabled={!!hold} loading={act.isPending && act.variables === 'approve'} onClick={() => act.mutate('approve')}>
              Validate
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Banner on the PO page: stages, what was sent back, and the QS check while the PO is with QS. */
export function PoValidationBanner({ projectId, poId, onChanged }: { projectId: string; poId: string; onChanged: () => void }) {
  const q = usePoValidation(projectId, poId);
  if (q.isLoading) return <LoadingBlock rows={1} />;
  if (q.error || !q.data) return null;
  const d = q.data;
  const atQs = d.request?.status === 'PENDING' && d.request.atQsStep;
  return (
    <div className="mb-4 space-y-3">
      <Stages stages={d.stages} />
      {d.request?.sentBack && ['RETURNED', 'REJECTED'].includes(d.po.status) && (
        <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <CornerUpLeft className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {d.request.sentBack.action === 'REJECT' ? 'Rejected' : 'Sent back'} by {d.request.sentBack.by} · {formatDateTime(d.request.sentBack.at)}
            {d.request.sentBack.comment && <span className="block font-medium">“{d.request.sentBack.comment}”</span>}
          </span>
        </div>
      )}
      {atQs && (
        <Card title="QS validation" subtitle="Check the PO against what was approved on each MR / PR line.">
          <QsLines d={d} onChanged={onChanged} withActions />
        </Card>
      )}
    </div>
  );
}

/** "Validation" tab on the PO page: line check, value check and split by MR. */
export function PoValidationPanel({ projectId, poId, onChanged }: { projectId: string; poId: string; onChanged: () => void }) {
  const q = usePoValidation(projectId, poId);
  if (q.isLoading) return <LoadingBlock rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-1 text-sm font-semibold text-ink">Line check</h3>
        <p className="mb-2 text-xs text-muted">Each PO line against the approved PR line it comes from (raised from the approved MR), less what other POs already order for it.</p>
        <QsLines d={d} onChanged={onChanged} withActions={false} />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold text-ink">Value check</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            ['PO total', d.value.total, `Net ${formatMoney(d.value.ordered)} before tax`],
            ['Received value (GRN)', d.value.received, `${Number(d.value.receivedPct).toLocaleString('en-IN')}% of the net order`],
            ['Invoiced', d.value.invoiced, 'Supplier invoices, before tax'],
          ].map(([label, v, hint]) => (
            <div key={label} className="rounded-lg border border-line p-3">
              <p className="text-xs text-muted">{label}</p>
              <p className="text-xl font-semibold tabular-nums">{formatMoney(v)}</p>
              <p className="text-xs text-muted">{hint}</p>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold text-ink">Split by project / MR</h3>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted">
              <tr className="text-left">
                <th className="px-3 py-2">Project</th>
                <th className="px-3 py-2">MR</th>
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Received</th>
                <th className="px-3 py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {d.split.map((s) => (
                <tr key={s.lineNo} className="border-t border-line">
                  <td className="px-3 py-2 font-mono text-xs">{s.project}</td>
                  <td className="px-3 py-2 font-mono text-xs">{s.mr ? <Link className="underline" to={`/procurement/mr/${s.mr.id}`}>{s.mr.number}</Link> : '—'}</td>
                  <td className="px-3 py-2">{s.description}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatQty(s.qty)} {s.unit}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatQty(s.received)}</td>
                  <td className={cx('px-3 py-2 text-right tabular-nums', Number(s.balance) > 0 && 'font-medium')}>{formatQty(s.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-xs text-muted">
        Status: <StatusBadge status={d.po.status} /> · raised by {d.po.createdBy} on {formatDateTime(d.po.createdAt)}
      </p>
    </div>
  );
}
