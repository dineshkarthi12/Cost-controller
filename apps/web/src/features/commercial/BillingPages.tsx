import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, BadgeCheck, Ban, FileDown, Plus, Send, Wallet, X } from 'lucide-react';
import { api, type Paged } from '../../lib/api';
import { tr } from '../../lib/i18n';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatMoneyCompact, formatQty, todayIso, formatMoneyShort } from '../../lib/format';
import { Badge, Button, Card, ConfirmDialog, DescriptionList, Dialog, ErrorState, Field, Input, KpiCard, LoadingBlock, PermissionDenied, Select, StatusBadge, TabPanel, Tabs, Textarea, cx } from '../../components/ui';
import { DataTable } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { ApprovalTimeline, AttachmentsPanel, AuditTimeline, CommentsPanel, PendingApprovalBar } from '../../components/record/Panels';
import { BulkDecisionDialog, type BulkAction } from '../../components/record/BulkDecision';
import { Page, PageHeader } from '../../components/layout/AppShell';

interface BillLine {
  id: string;
  description: string;
  unit: string;
  rate: string;
  previousQty: string;
  currentQty: string;
  cumulativeQty: string;
  currentAmount: string;
  cumulativeAmount: string;
  measurementIds?: string[];
}
interface ContractorBill {
  id: string;
  number: string;
  billSeq: number;
  status: string;
  periodFrom: string;
  periodTo: string;
  grossToDate: string;
  previousGross: string;
  currentWorkValue: string;
  variationValue: string;
  retention: string;
  advanceRecovery: string;
  otherDeductions: string;
  deductionNotes: string | null;
  taxAmount: string;
  tdsAmount?: string;
  tdsRate?: string;
  tdsSection?: string | null;
  netPayable: string;
  paidAmount: string;
  contractorInvoiceNo: string | null;
  dueDate: string | null;
  certifiedAt: string | null;
  contractorId?: string;
  contractor: { id?: string; name: string };
  subcontract: { id?: string; number: string; title: string; retentionPct?: string; advanceRecoveryPct?: string; taxRate?: string };
  lines?: BillLine[];
  payments?: Array<{ id: string; amount: string; retentionRelease: boolean; payment: { number: string; date: string; status: string } }>;
  _permissions?: { canSubmit: boolean; canCancel: boolean };
}

function NewBillDialog({ open, onOpenChange, subcontractId }: { open: boolean; onOpenChange: (o: boolean) => void; subcontractId?: string | null }) {
  const projectId = useProjectId();
  const navigate = useNavigate();
  const [f, setF] = useState({ subcontractId: subcontractId ?? null, periodFrom: '', periodTo: todayIso(), contractorInvoiceNo: '', otherDeductions: '', deductionNotes: '' });
  useEffect(() => setF((x) => ({ ...x, subcontractId: subcontractId ?? x.subcontractId })), [subcontractId]);
  const m = useMutation({
    mutationFn: () => api.post<ContractorBill>(`/projects/${projectId}/billing/contractor-bills`, { ...f, periodFrom: f.periodFrom || undefined, otherDeductions: f.otherDeductions || undefined, deductionNotes: f.deductionNotes || undefined, contractorInvoiceNo: f.contractorInvoiceNo || undefined }),
    onSuccess: (b) => { toast.success(`RA bill ${b.number} prepared`); navigate(`/subcontractor-bills/${b.id}`); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Prepare RA bill" description="Quantities come only from certified measurements not yet billed. Previous bills, retention, advance recovery and tax are calculated by the system." footer={<Button loading={m.isPending} disabled={!f.subcontractId} onClick={() => m.mutate()}>Prepare bill</Button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Subcontract" required className="sm:col-span-2"><RefSelect source="subcontracts" value={f.subcontractId} onChange={(v) => setF({ ...f, subcontractId: v })} /></Field>
        <Field label="Period from" help="Blank: the day after the last bill"><Input type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} /></Field>
        <Field label="Period to" required help="Certified measurements up to this date are included"><Input type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} /></Field>
        <Field label="Contractor invoice no."><Input value={f.contractorInvoiceNo} onChange={(e) => setF({ ...f, contractorInvoiceNo: e.target.value })} /></Field>
        <Field label="Other deductions"><Input inputMode="decimal" value={f.otherDeductions} onChange={(e) => setF({ ...f, otherDeductions: e.target.value })} /></Field>
        <Field label="Deduction notes" className="sm:col-span-2"><Textarea value={f.deductionNotes} onChange={(e) => setF({ ...f, deductionNotes: e.target.value })} placeholder="e.g. material recovery, debit for rework" /></Field>
      </div>
    </Dialog>
  );
}

export function ContractorBillsPage() {
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const newFor = params.get('new');
  const [open, setOpen] = useState(!!newFor);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [decision, setDecision] = useState<BulkAction | null>(null);
  const q = useQuery({ queryKey: ['p', 'cbills', projectId, status, page], queryFn: () => api.get<Paged<ContractorBill>>(`/projects/${projectId}/billing/contractor-bills`, { status, page }) });
  if (!can('subbill.view')) return <PermissionDenied />;
  const cur = project?.currency;
  const rows = (q.data?.items ?? []).filter((r) => picked.has(r.id));
  const submitted = rows.filter((r) => r.status === 'SUBMITTED');
  // Certified bills of one contractor are paid together in one voucher.
  const payable = can('payable.manage') && rows.length > 0 && rows.every((r) => ['CERTIFIED', 'PARTIALLY_PAID'].includes(r.status));
  const oneContractor = new Set(rows.map((r) => r.contractorId)).size === 1 && !!rows[0]?.contractorId;
  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5';
  return (
    <>
      <PageHeader title="Subcontractor billing" subtitle="Running account (RA) bills. Submission never certifies a bill — certification is a workflow approval, after which actual cost is recognised." actions={can('subbill.manage') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Prepare RA bill</Button>} />
      <Card bodyClassName="p-0">
        <div className="border-b border-line p-3">
          <Select className="w-48" aria-label="Status" options={['DRAFT', 'SUBMITTED', 'RETURNED', 'CERTIFIED', 'PARTIALLY_PAID', 'PAID', 'REJECTED', 'CANCELLED']} placeholder="All statuses" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} />
        </div>
        <DataTable
          rows={q.data?.items}
          loading={q.isLoading}
          error={q.error}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/subcontractor-bills/${r.id}`)}
          selection={{ selected: picked, onChange: setPicked }}
          empty={{ title: 'No RA bills', description: 'Certify measurements against an approved subcontract, then prepare a bill.' }}
          columns={[
            { key: 'n', header: 'Bill', cell: (r) => <span className="font-medium text-navy-800">{r.number}</span> },
            { key: 'c', header: 'Contractor', cell: (r) => <span><span className="block">{r.contractor.name}</span><span className="text-xs text-muted">{r.subcontract.number}</span></span> },
            { key: 'p', header: 'Period', cell: (r) => `${formatDate(r.periodFrom)} – ${formatDate(r.periodTo)}`, hideOnMobile: true },
            { key: 'w', header: 'Work value', align: 'right', cell: (r) => formatMoneyShort(r.currentWorkValue, cur) },
            { key: 'net', header: 'Net payable', align: 'right', cell: (r) => formatMoneyShort(r.netPayable, cur) },
            { key: 'paid', header: 'Paid', align: 'right', cell: (r) => formatMoneyShort(r.paidAmount, cur), hideOnMobile: true },
            { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          ]}
          pagination={q.data ? { page, pageSize: q.data.pageSize, total: q.data.total, onPage: setPage } : undefined}
        />
      </Card>
      {rows.length > 0 && (
        <div className="fixed bottom-24 left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-xl bg-[#0f172a] py-2 ps-3.5 pe-2 text-[12.5px] text-white shadow-[0_14px_30px_-10px_rgba(15,23,42,0.55)] lg:bottom-20" role="toolbar" aria-label="Bulk actions">
          <span className="whitespace-nowrap">{rows.length} selected · <b className="tabular-nums">{formatMoneyShort(String(rows.reduce((a, r) => a + Number(r.netPayable), 0)), cur)}</b></span>
          <span className="mx-1 h-5 w-px bg-white/20" aria-hidden />
          {submitted.length > 0 && (
            <>
              <button className={cx(btn, 'bg-emerald-500 font-semibold hover:bg-emerald-600')} onClick={() => setDecision('approve')}><BadgeCheck className="h-3.5 w-3.5" /> Approve</button>
              <button className={cx(btn, 'bg-white/10 hover:bg-white/20')} onClick={() => setDecision('return')}>Return</button>
            </>
          )}
          {payable && (
            <button className={cx(btn, 'bg-emerald-500 font-semibold hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50')} disabled={!oneContractor} title={oneContractor ? undefined : tr('Pick bills of one contractor to pay them together')} onClick={() => navigate(`/payables/payments/new?party=${rows[0].contractorId}&doc=${rows.map((r) => r.id).join(',')}`)}><Wallet className="h-3.5 w-3.5" /> Pay</button>
          )}
          <button className={cx(btn, 'bg-white/10 hover:bg-white/20')} onClick={() => window.open(api.url(`/projects/${projectId}/billing/contractor-bills/${rows[0].id}/pdf`), '_blank')} disabled={rows.length !== 1} title={rows.length === 1 ? undefined : 'Pick one bill for its PDF'}><FileDown className="h-3.5 w-3.5" /> PDF</button>
          <button className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20" aria-label="Clear selection" onClick={() => setPicked(new Set())}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      <BulkDecisionDialog action={decision} count={submitted.length} payload={{ entities: submitted.map((r) => ({ docType: 'CONTRACTOR_BILL', entityId: r.id })) }} onClose={(changed) => { setDecision(null); if (changed) setPicked(new Set()); }} />
      {open && <NewBillDialog open={open} subcontractId={newFor} onOpenChange={(o) => { setOpen(o); if (!o && newFor) { params.delete('new'); setParams(params, { replace: true }); } }} />}
    </>
  );
}

function CalcTable({ b, cur }: { b: { grossToDate: string; previousGross: string; currentWorkValue: string; variationValue: string; taxAmount: string; retention: string; advanceRecovery: string; otherDeductions: string; net: string; tdsAmount?: string; tdsRate?: string; tdsSection?: string | null }; cur?: string }) {
  const rows: Array<[string, string, boolean?]> = [
    ['Gross value to date (incl. variations)', b.grossToDate],
    ['Less: previously certified', `-${b.previousGross}`],
    ['Current work value', b.currentWorkValue, true],
    ['Add: tax', b.taxAmount],
    ['Less: retention', `-${b.retention}`],
    ['Less: advance recovery', `-${b.advanceRecovery}`],
    ['Less: other deductions', `-${b.otherDeductions}`],
    ...(Number(b.tdsAmount ?? 0) > 0 ? [[`Less: TDS (${b.tdsSection ?? '194C'} @ ${Math.round(Number(b.tdsRate ?? 0) * 10000) / 100}% of work value)`, `-${b.tdsAmount}`] as [string, string]] : []),
    ['Net payable', b.net, true],
  ];
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map(([l, v, strong]) => (
          <tr key={l} className={cx('border-t border-line', strong && 'font-semibold')}>
            <td className="py-1.5">{l}</td>
            <td className="py-1.5 text-end tabular-nums">{formatMoney(v.replace('--', ''), cur)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LinesTable({ lines, cur }: { lines: BillLine[]; cur?: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs text-muted">
          <tr>
            <th className="px-3 py-2 text-start">Item</th>
            <th className="px-3 py-2 text-end">Rate</th>
            <th className="px-3 py-2 text-end">Previous</th>
            <th className="px-3 py-2 text-end">This bill</th>
            <th className="px-3 py-2 text-end">Cumulative</th>
            <th className="px-3 py-2 text-end">This bill amount</th>
            <th className="px-3 py-2 text-end">Cumulative amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-t border-line">
              <td className="px-3 py-2">{l.description}{l.measurementIds?.length ? <span className="block text-xs text-muted">{l.measurementIds.length} certified measurement(s)</span> : null}</td>
              <td className="px-3 py-2 text-end tabular-nums">{formatMoney(l.rate, cur)}/{l.unit}</td>
              <td className="px-3 py-2 text-end tabular-nums">{formatQty(l.previousQty, 3)}</td>
              <td className="px-3 py-2 text-end tabular-nums font-medium">{formatQty(l.currentQty, 3)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{formatQty(l.cumulativeQty, 3)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{formatMoney(l.currentAmount, cur)}</td>
              <td className="px-3 py-2 text-end tabular-nums">{formatMoney(l.cumulativeAmount, cur)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ContractorBillDetail() {
  const { id = '' } = useParams();
  const projectId = useProjectId();
  const { project, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState('summary');
  const [cancel, setCancel] = useState(false);
  const q = useQuery({ queryKey: ['p', 'cbill', id], queryFn: () => api.get<ContractorBill>(`/projects/${projectId}/billing/contractor-bills/${id}`) });
  const inv = () => void qc.invalidateQueries({ queryKey: ['p'] });
  const submit = useMutation({ mutationFn: () => api.post(`/projects/${projectId}/billing/contractor-bills/${id}/submit`), onSuccess: () => { toast.success('Submitted for certification'); inv(); }, onError: (e: Error) => toast.error(e.message) });
  const cancelM = useMutation({ mutationFn: (reason: string) => api.post(`/projects/${projectId}/billing/contractor-bills/${id}/cancel`, { reason }), onSuccess: () => { toast.success('Bill cancelled; measurements released'); setCancel(false); inv(); }, onError: (e: Error) => toast.error(e.message) });
  if (q.isLoading) return <Page><LoadingBlock rows={6} /></Page>;
  if (q.error || !q.data) return <Page><ErrorState error={q.error} /></Page>;
  const b = q.data;
  const cur = project?.currency;
  const unpaid = Number(b.netPayable) - Number(b.paidAmount);
  const canPay = ['CERTIFIED', 'PARTIALLY_PAID'].includes(b.status) && unpaid > 0.004;
  const payUrl = `/payables/payments/new?party=${b.contractor.id ?? ''}&doc=${b.id}`;
  return (
    <Page>
      <PageHeader
        breadcrumbs={[{ label: 'Subcontractor billing', to: '/subcontractor-bills' }, { label: b.number }]}
        title={<span className="flex items-center gap-3">{b.number} <StatusBadge status={b.status} /></span>}
        subtitle={`${b.contractor.name} · ${b.subcontract.number} ${b.subcontract.title} · RA-${b.billSeq}`}
        actions={
          <>
            <Button variant="outline" icon={<FileDown className="h-4 w-4" />} onClick={() => window.open(api.url(`/projects/${projectId}/billing/contractor-bills/${id}/pdf`), '_blank')}>PDF</Button>
            {b._permissions?.canSubmit && <Button icon={<Send className="h-4 w-4" />} loading={submit.isPending} onClick={() => submit.mutate()}>Submit for certification</Button>}
            {canPay && can('payable.manage') && b.contractor.id && <Button variant="success" icon={<Wallet className="h-4 w-4" />} onClick={() => navigate(payUrl)}>Record payment</Button>}
            {b._permissions?.canCancel && <Button variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={() => setCancel(true)}>Cancel</Button>}
          </>
        }
      />
      <PendingApprovalBar docType="CONTRACTOR_BILL" entityId={b.id} onOpen={() => setTab('approvals')} />
      {['DRAFT', 'SUBMITTED', 'RETURNED'].includes(b.status) && <p className="mb-4 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"><AlertTriangle className="h-4 w-4" />Not certified. No cost is recognised until the certification workflow completes.</p>}
      {canPay && (
        <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
          <BadgeCheck className="h-4 w-4 shrink-0" />
          <span>Certified. Next step: payment.</span>
          <span>Still to pay:</span>
          <b>{formatMoney(String(unpaid), cur)}</b>
          <span>{can('payable.manage') ? 'Use Record payment.' : 'Finance records it in Payables → Payments.'}</span>
        </p>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Current work value" value={formatMoneyCompact(b.currentWorkValue, cur)} />
        <KpiCard label="Net payable" value={formatMoneyCompact(b.netPayable, cur)} />
        <KpiCard label="Paid" value={formatMoneyCompact(b.paidAmount, cur)} tone="success" />
        <KpiCard label="Retention this bill" value={formatMoneyCompact(b.retention, cur)} tone="neutral" />
      </div>
      <Card bodyClassName="p-0">
        <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'summary', label: 'Calculation' }, { value: 'lines', label: 'Bill lines', count: b.lines?.length }, { value: 'approvals', label: 'Certification' }, { value: 'payments', label: 'Payments', count: b.payments?.length }, { value: 'attachments', label: 'Attachments' }, { value: 'comments', label: 'Comments' }, { value: 'history', label: 'History' }]} className="px-4 pt-1">
          <TabPanel value="summary" className="grid gap-6 py-5 lg:grid-cols-2">
            <CalcTable b={{ ...b, net: b.netPayable }} cur={cur} />
            <DescriptionList columns={2} items={[{ label: 'Bill period', value: `${formatDate(b.periodFrom)} – ${formatDate(b.periodTo)}` }, { label: 'Contractor invoice', value: b.contractorInvoiceNo }, { label: 'Certified on', value: formatDate(b.certifiedAt) }, { label: 'Payment due', value: formatDate(b.dueDate) }, { label: 'Retention %', value: b.subcontract.retentionPct ? `${(Number(b.subcontract.retentionPct) * 100).toFixed(2)}%` : null }, { label: 'Advance recovery %', value: b.subcontract.advanceRecoveryPct ? `${(Number(b.subcontract.advanceRecoveryPct) * 100).toFixed(2)}%` : null }, { label: 'Deduction notes', value: b.deductionNotes, span: 2 }]} />
          </TabPanel>
          <TabPanel value="lines" className="py-4">{b.lines && <LinesTable lines={b.lines} cur={cur} />}</TabPanel>
          <TabPanel value="approvals" className="py-4"><ApprovalTimeline docType="CONTRACTOR_BILL" entityId={b.id} onChanged={inv} /></TabPanel>
          <TabPanel value="payments" className="py-4">
            {b.payments?.length ? (
              <ul className="divide-y divide-line">{b.payments.map((p) => <li key={p.id} className="flex justify-between py-2 text-sm"><span>{p.payment.number} · {formatDate(p.payment.date)} {p.retentionRelease && <Badge>Retention release</Badge>}</span><span className="flex items-center gap-2">{formatMoney(p.amount, cur)} <StatusBadge status={p.payment.status} /></span></li>)}</ul>
            ) : (
              <p className="flex flex-wrap gap-x-1 text-sm text-muted">
                <span>No payments allocated.</span>
                {canPay && !can('payable.manage') && <span>Finance records it in Payables → Payments.</span>}
              </p>
            )}
          </TabPanel>
          <TabPanel value="attachments" className="py-4"><AttachmentsPanel entityType="contractorBill" entityId={b.id} /></TabPanel>
          <TabPanel value="comments" className="py-4"><CommentsPanel entityType="contractorBill" entityId={b.id} /></TabPanel>
          <TabPanel value="history" className="py-4"><AuditTimeline entityType="contractorBill" entityId={b.id} /></TabPanel>
        </Tabs>
      </Card>
      <ConfirmDialog open={cancel} onOpenChange={setCancel} title="Cancel this bill?" message="The measurements included are released and can be billed again." requireReason tone="danger" confirmLabel="Cancel bill" loading={cancelM.isPending} onConfirm={(r) => cancelM.mutate(r)} />
    </Page>
  );
}

interface SubSummary {
  id: string;
  number: string;
  title: string;
  contractor: string;
  status: string;
  contractValue: string;
  certifiedToDate: string;
  percentCertified: string | null;
  netPayableToDate: string;
  paidToDate: string;
  retentionHeld: string;
  advanceOutstanding: string;
}

export function SubcontractSummary() {
  const projectId = useProjectId();
  const { project } = useAuth();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['p', 'sub-summary', projectId], queryFn: () => api.get<SubSummary[]>(`/projects/${projectId}/billing/subcontract-summary`) });
  const cur = project?.currency;
  return (
    <>
      <PageHeader title="Subcontract reconciliation" subtitle="Contract value vs certified, net payable, paid, retention held and advance outstanding." />
      <Card bodyClassName="p-0">
        <DataTable
          rows={q.data}
          loading={q.isLoading}
          error={q.error}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/subcontractors/contracts/${r.id}`)}
          columns={[
            { key: 'n', header: 'Work order', cell: (r) => <span><span className="block font-medium text-navy-800">{r.number}</span><span className="text-xs text-muted">{r.title}</span></span> },
            { key: 'c', header: 'Contractor', cell: (r) => r.contractor },
            { key: 'cv', header: 'Contract', align: 'right', cell: (r) => formatMoneyCompact(r.contractValue, cur) },
            { key: 'cert', header: 'Certified', align: 'right', cell: (r) => <span>{formatMoneyCompact(r.certifiedToDate, cur)} <span className="text-xs text-muted">{r.percentCertified ? `${(Number(r.percentCertified) * 100).toFixed(0)}%` : ''}</span></span> },
            { key: 'net', header: 'Net payable', align: 'right', cell: (r) => formatMoneyCompact(r.netPayableToDate, cur), hideOnMobile: true },
            { key: 'paid', header: 'Paid', align: 'right', cell: (r) => formatMoneyCompact(r.paidToDate, cur) },
            { key: 'ret', header: 'Retention held', align: 'right', cell: (r) => formatMoneyCompact(r.retentionHeld, cur), hideOnMobile: true },
            { key: 'adv', header: 'Advance o/s', align: 'right', cell: (r) => formatMoneyCompact(r.advanceOutstanding, cur), hideOnMobile: true },
            { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      </Card>
    </>
  );
}

interface ClientBill {
  id: string;
  number: string;
  billSeq: number;
  type: string;
  status: string;
  periodFrom: string;
  periodTo: string;
  grossToDate: string;
  previousGross: string;
  currentWorkValue: string;
  variationValue: string;
  retention: string;
  advanceRecovery: string;
  otherDeductions: string;
  taxAmount: string;
  netAmount: string;
  certifiedAmount: string | null;
  receivedAmount: string;
  invoiceNo: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  disputeNotes: string | null;
  lines?: BillLine[];
  receipts?: Array<{ id: string; amount: string; payment: { number: string; date: string; status: string } }>;
  _permissions?: { canSubmit: boolean; canCertify: boolean; canDispute: boolean };
}

interface Aging {
  rows: Array<{ id: string; number: string; invoiceNo: string | null; dueDate: string | null; outstanding: string; daysOverdue: number; bucket: string; status: string }>;
  buckets: Record<string, string>;
  retentionReceivable: string;
}

export function ClientBillingPage() {
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ periodFrom: '', periodTo: todayIso(), type: 'RA', milestoneId: null as string | null });
  const bills = useQuery({ queryKey: ['p', 'client-bills', projectId], queryFn: () => api.get<Paged<ClientBill>>(`/projects/${projectId}/billing/client-bills`) });
  const aging = useQuery({ queryKey: ['p', 'ar-aging', projectId], queryFn: () => api.get<Aging>(`/projects/${projectId}/billing/receivables-aging`) });
  const create = useMutation({ mutationFn: () => api.post<ClientBill>(`/projects/${projectId}/billing/client-bills`, { ...f, periodFrom: f.periodFrom || undefined, milestoneId: f.milestoneId ?? undefined }), onSuccess: (b) => { toast.success(`Client bill ${b.number} prepared`); navigate(`/client-billing/bills/${b.id}`); }, onError: (e: Error) => toast.error(e.message) });
  if (!can('clientbill.view')) return <PermissionDenied />;
  const cur = project?.currency;
  const total = Object.values(aging.data?.buckets ?? {}).reduce((a, v) => a + Number(v), 0);
  return (
    <>
      <PageHeader title="Client billing & receivables" subtitle="Client RA bills use certified quantities at contract rates plus approved variations. Receivables are kept separate from payables." actions={can('clientbill.manage') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Prepare client bill</Button>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <KpiCard label="Outstanding receivables" value={formatMoneyCompact(String(total), cur)} />
        {Object.entries(aging.data?.buckets ?? {}).map(([k, v]) => <KpiCard key={k} label={k === 'current' ? 'Not yet due' : k === 'd90plus' ? '90+ days' : `${k.slice(1)} days`} value={formatMoneyCompact(v, cur)} tone={k !== 'current' && Number(v) > 0 ? 'warning' : 'neutral'} />)}
        <KpiCard label="Retention receivable" value={formatMoneyCompact(aging.data?.retentionReceivable ?? '0', cur)} tone="neutral" />
      </div>
      <Card bodyClassName="p-0" title="Client bills">
        <DataTable
          rows={bills.data?.items}
          loading={bills.isLoading}
          error={bills.error}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/client-billing/bills/${r.id}`)}
          empty={{ title: 'No client bills yet' }}
          columns={[
            { key: 'n', header: 'Bill', cell: (r) => <span className="font-medium text-navy-800">{r.number}</span> },
            { key: 't', header: 'Type', cell: (r) => r.type },
            { key: 'p', header: 'Period', cell: (r) => `${formatDate(r.periodFrom)} – ${formatDate(r.periodTo)}`, hideOnMobile: true },
            { key: 'claim', header: 'Claimed (net)', align: 'right', cell: (r) => formatMoneyShort(r.netAmount, cur) },
            { key: 'cert', header: 'Certified', align: 'right', cell: (r) => (r.certifiedAmount ? formatMoneyShort(r.certifiedAmount, cur) : '—') },
            { key: 'rec', header: 'Received', align: 'right', cell: (r) => formatMoneyShort(r.receivedAmount, cur), hideOnMobile: true },
            { key: 'inv', header: 'Invoice', cell: (r) => r.invoiceNo ?? '—', hideOnMobile: true },
            { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      </Card>
      <Dialog open={open} onOpenChange={setOpen} title="Prepare client bill" footer={<Button loading={create.isPending} onClick={() => create.mutate()}>Prepare bill</Button>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bill type"><Select options={['RA', 'MILESTONE', 'FINAL']} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} /></Field>
          {f.type === 'MILESTONE' && <Field label="Milestone"><RefSelect source="milestones" value={f.milestoneId} onChange={(v) => setF({ ...f, milestoneId: v })} /></Field>}
          <Field label="Period from" help="Blank: the day after the last bill"><Input type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} /></Field>
          <Field label="Period to"><Input type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} /></Field>
        </div>
      </Dialog>
    </>
  );
}

/** GST e-invoice of a client bill: what is missing, the JSON to upload on the portal, and the IRN it returns. */
function EInvoicePanel({ billId, canManage }: { billId: string; canManage: boolean }) {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const url = `/projects/${projectId}/billing/client-bills/${billId}/einvoice`;
  const q = useQuery({ queryKey: ['p', 'einvoice', billId], queryFn: () => api.get<{ issues: string[]; irn: string | null; irnAckNo: string | null; irnAckDate: string | null; json: { ValDtls: Record<string, number> } }>(url) });
  const [f, setF] = useState({ irn: '', ackNo: '', ackDate: todayIso() });
  const save = useMutation({ mutationFn: () => api.put(`/projects/${projectId}/billing/client-bills/${billId}/irn`, f), onSuccess: () => { toast.success('IRN recorded'); void qc.invalidateQueries({ queryKey: ['p', 'einvoice', billId] }); }, onError: (e: Error) => toast.error(e.message) });
  if (q.isLoading) return <LoadingBlock rows={3} />;
  if (!q.data) return null;
  const d = q.data;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3 text-sm">
        {d.issues.length ? (
          <div className="rounded-lg bg-amber-50 p-3 text-amber-900" role="status">
            <p className="font-medium">Before the portal accepts this e-invoice:</p>
            <ul className="mt-1 list-disc ps-5">{d.issues.map((i) => <li key={i}>{i}</li>)}</ul>
          </div>
        ) : (
          <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">Ready: every field the portal needs is filled in.</p>
        )}
        <DescriptionList columns={2} items={[{ label: 'Taxable value', value: formatMoney(String(d.json.ValDtls.AssVal)) }, { label: 'CGST + SGST', value: formatMoney(String(d.json.ValDtls.CgstVal + d.json.ValDtls.SgstVal)) }, { label: 'IGST', value: formatMoney(String(d.json.ValDtls.IgstVal)) }, { label: 'Invoice value', value: formatMoney(String(d.json.ValDtls.TotInvVal)) }]} />
        <Button variant="outline" onClick={() => window.location.assign(api.url(url, { download: '1' }))}>Download e-invoice JSON</Button>
        <p className="text-xs text-muted">Upload the JSON on the e-invoice portal (einvoice1.gst.gov.in → e-Invoice → Bulk upload), then record the IRN it returns here. SAC code and company GSTIN are set in Settings.</p>
      </div>
      <div className="space-y-3 text-sm">
        {d.irn ? (
          <DescriptionList columns={2} items={[{ label: 'IRN', value: <span className="break-all font-mono text-xs">{d.irn}</span> }, { label: 'Ack no.', value: d.irnAckNo }, { label: 'Ack date', value: formatDate(d.irnAckDate) }]} />
        ) : canManage ? (
          <div className="space-y-3">
            <Field label="IRN (64 characters)"><Input value={f.irn} onChange={(e) => setF({ ...f, irn: e.target.value.trim() })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Ack no."><Input value={f.ackNo} onChange={(e) => setF({ ...f, ackNo: e.target.value })} /></Field>
              <Field label="Ack date"><Input type="date" value={f.ackDate} onChange={(e) => setF({ ...f, ackDate: e.target.value })} /></Field>
            </div>
            <Button loading={save.isPending} disabled={f.irn.length !== 64 || !f.ackNo} onClick={() => save.mutate()}>Record IRN</Button>
          </div>
        ) : (
          <p className="text-muted">No IRN recorded yet.</p>
        )}
      </div>
    </div>
  );
}

export function ClientBillDetail() {
  const { id = '' } = useParams();
  const projectId = useProjectId();
  const { project } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState('summary');
  const [cert, setCert] = useState(false);
  const [dispute, setDispute] = useState(false);
  const [c, setC] = useState({ certifiedAmount: '', invoiceNo: '', invoiceDate: todayIso(), dueDate: '', notes: '' });
  const q = useQuery({ queryKey: ['p', 'client-bill', id], queryFn: () => api.get<ClientBill>(`/projects/${projectId}/billing/client-bills/${id}`) });
  const inv = () => void qc.invalidateQueries({ queryKey: ['p'] });
  const submit = useMutation({ mutationFn: () => api.post(`/projects/${projectId}/billing/client-bills/${id}/submit`), onSuccess: () => { toast.success('Submitted for internal approval'); inv(); }, onError: (e: Error) => toast.error(e.message) });
  const certify = useMutation({ mutationFn: () => api.post(`/projects/${projectId}/billing/client-bills/${id}/client-certification`, { ...c, notes: c.notes || undefined }), onSuccess: () => { toast.success('Client certification recorded'); setCert(false); inv(); }, onError: (e: Error) => toast.error(e.message) });
  const disputeM = useMutation({ mutationFn: (notes: string) => api.post(`/projects/${projectId}/billing/client-bills/${id}/dispute`, { notes }), onSuccess: () => { toast.success('Marked as disputed'); setDispute(false); inv(); }, onError: (e: Error) => toast.error(e.message) });
  if (q.isLoading) return <Page><LoadingBlock rows={6} /></Page>;
  if (q.error || !q.data) return <Page><ErrorState error={q.error} /></Page>;
  const b = q.data;
  const cur = project?.currency;
  return (
    <Page>
      <PageHeader
        breadcrumbs={[{ label: 'Client billing', to: '/client-billing' }, { label: b.number }]}
        title={<span className="flex items-center gap-3">{b.number} <StatusBadge status={b.status} /></span>}
        subtitle={`${b.type} bill ${b.billSeq} · ${formatDate(b.periodFrom)} – ${formatDate(b.periodTo)}`}
        actions={
          <>
            {b._permissions?.canSubmit && <Button icon={<Send className="h-4 w-4" />} loading={submit.isPending} onClick={() => submit.mutate()}>Submit for approval</Button>}
            {b._permissions?.canCertify && <Button variant="success" icon={<BadgeCheck className="h-4 w-4" />} onClick={() => { setC({ ...c, certifiedAmount: b.netAmount }); setCert(true); }}>Record client certification</Button>}
            {b._permissions?.canDispute && <Button variant="outline" onClick={() => setDispute(true)}>Mark disputed</Button>}
          </>
        }
      />
      <PendingApprovalBar docType="CLIENT_BILL" entityId={b.id} onOpen={() => setTab('approvals')} />
      {b.disputeNotes && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Notes: {b.disputeNotes}</p>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Claimed (net)" value={formatMoneyCompact(b.netAmount, cur)} />
        <KpiCard label="Certified by client" value={b.certifiedAmount ? formatMoneyCompact(b.certifiedAmount, cur) : '—'} tone="success" />
        <KpiCard label="Received" value={formatMoneyCompact(b.receivedAmount, cur)} tone="success" />
        <KpiCard label="Outstanding" value={formatMoneyCompact(String(Number(b.certifiedAmount ?? 0) - Number(b.receivedAmount)), cur)} tone="warning" />
      </div>
      <Card bodyClassName="p-0">
        <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'summary', label: 'Calculation' }, { value: 'lines', label: 'BOQ lines', count: b.lines?.length }, { value: 'einvoice', label: 'e-Invoice' }, { value: 'approvals', label: 'Approvals' }, { value: 'receipts', label: 'Receipts', count: b.receipts?.length }, { value: 'attachments', label: 'Attachments' }, { value: 'history', label: 'History' }]} className="px-4 pt-1">
          <TabPanel value="summary" className="grid gap-6 py-5 lg:grid-cols-2">
            <CalcTable b={{ ...b, net: b.netAmount }} cur={cur} />
            <DescriptionList columns={2} items={[{ label: 'Invoice no.', value: b.invoiceNo }, { label: 'Invoice date', value: formatDate(b.invoiceDate) }, { label: 'Payment due', value: formatDate(b.dueDate) }, { label: 'Approved variations to date', value: formatMoney(b.variationValue, cur) }]} />
          </TabPanel>
          <TabPanel value="lines" className="py-4">{b.lines && <LinesTable lines={b.lines} cur={cur} />}</TabPanel>
          <TabPanel value="einvoice" className="py-4">{tab === 'einvoice' && <EInvoicePanel billId={b.id} canManage={!!b._permissions?.canDispute || !!b._permissions?.canCertify} />}</TabPanel>
          <TabPanel value="approvals" className="py-4"><ApprovalTimeline docType="CLIENT_BILL" entityId={b.id} onChanged={inv} /></TabPanel>
          <TabPanel value="receipts" className="py-4">
            {b.receipts?.length ? <ul className="divide-y divide-line">{b.receipts.map((r) => <li key={r.id} className="flex justify-between py-2 text-sm"><span>{r.payment.number} · {formatDate(r.payment.date)}</span><span className="flex items-center gap-2">{formatMoney(r.amount, cur)} <StatusBadge status={r.payment.status} /></span></li>)}</ul> : <p className="text-sm text-muted">No receipts yet. Record receipts in Payments & receipts.</p>}
          </TabPanel>
          <TabPanel value="attachments" className="py-4"><AttachmentsPanel entityType="clientBill" entityId={b.id} /></TabPanel>
          <TabPanel value="history" className="py-4"><AuditTimeline entityType="clientBill" entityId={b.id} /></TabPanel>
        </Tabs>
      </Card>
      <Dialog open={cert} onOpenChange={setCert} title="Client certification" description="Record what the client/engineer certified. It may be less than claimed; it cannot exceed the claim." footer={<Button loading={certify.isPending} disabled={!c.certifiedAmount || !c.invoiceNo || !c.dueDate} onClick={() => certify.mutate()}>Save</Button>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Certified amount" required><Input inputMode="decimal" value={c.certifiedAmount} onChange={(e) => setC({ ...c, certifiedAmount: e.target.value })} /></Field>
          <Field label="Tax invoice no." required><Input value={c.invoiceNo} onChange={(e) => setC({ ...c, invoiceNo: e.target.value })} /></Field>
          <Field label="Invoice date" required><Input type="date" value={c.invoiceDate} onChange={(e) => setC({ ...c, invoiceDate: e.target.value })} /></Field>
          <Field label="Payment due" required><Input type="date" value={c.dueDate} onChange={(e) => setC({ ...c, dueDate: e.target.value })} /></Field>
          <Field label="Notes (deductions by client)" className="sm:col-span-2"><Textarea value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} /></Field>
        </div>
      </Dialog>
      <ConfirmDialog open={dispute} onOpenChange={setDispute} title="Mark bill as disputed" message="Record the disputed items and amounts." requireReason reasonLabel="Dispute notes" tone="danger" confirmLabel="Mark disputed" loading={disputeM.isPending} onConfirm={(n) => disputeM.mutate(n)} />
    </Page>
  );
}
