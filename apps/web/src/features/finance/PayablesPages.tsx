import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileDown, Plus } from 'lucide-react';
import { RESOURCES } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatMoneyCompact, todayIso, formatMoneyShort } from '../../lib/format';
import { Button, Card, Checkbox, Dialog, Field, Input, KpiCard, LoadingBlock, PermissionDenied, Select, Textarea } from '../../components/ui';
import { DataTable } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { ResourceForm } from '../../components/forms/ResourceForm';
import { Page, PageHeader } from '../../components/layout/AppShell';
import type { Rec } from '../resources/ResourceViews';

interface ReportResult {
  columns: Array<{ key: string; label: string; type?: string }>;
  rows: Array<Record<string, string | number>>;
  totals?: Record<string, string>;
}

const TALLY_KINDS = [
  { key: 'purchase', label: 'Supplier invoices (Purchase)' },
  { key: 'subcontract', label: 'Certified RA bills (Journal, with TDS & retention)' },
  { key: 'expense', label: 'Approved expenses (Journal)' },
  { key: 'payment', label: 'Payments & receipts' },
  { key: 'sales', label: 'Client bills (Sales)' },
];

/** Downloads approved documents of a period as Tally XML (party ledgers first, then vouchers). */
function TallyExportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const projectId = useProjectId();
  const today = todayIso();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [kinds, setKinds] = useState<string[]>(TALLY_KINDS.map((k) => k.key));
  const params = { from, to, kinds: kinds.join(',') };
  const ok = !!from && !!to && from <= to && kinds.length > 0;
  const preview = useQuery({
    queryKey: ['p', 'tally-preview', projectId, params],
    queryFn: () => api.get<{ vouchers: number; parties: number; byType: Array<{ type: string; count: number; amount: string }> }>(`/projects/${projectId}/accounting/tally/preview`, params),
    enabled: open && ok,
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Export to Tally"
      description="Approved documents of the period as Tally XML. In Tally: Gateway → Import → Masters (party ledgers file) first, then Import → Vouchers. Importing the same period again updates the vouchers instead of duplicating them."
      footer={
        <>
          <Button variant="outline" icon={<FileDown className="h-4 w-4" />} disabled={!ok} onClick={() => window.location.assign(api.url(`/projects/${projectId}/accounting/tally/masters`, params))}>
            Party ledgers
          </Button>
          <Button icon={<FileDown className="h-4 w-4" />} disabled={!ok || !preview.data?.vouchers} onClick={() => window.location.assign(api.url(`/projects/${projectId}/accounting/tally`, params))}>
            Vouchers
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From" htmlFor="tally-from"><Input id="tally-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To" htmlFor="tally-to"><Input id="tally-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <div className="space-y-2">
          {TALLY_KINDS.map((k) => (
            <Checkbox key={k.key} label={k.label} checked={kinds.includes(k.key)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k.key] : kinds.filter((x) => x !== k.key))} />
          ))}
        </div>
        <div className="rounded-lg border border-line bg-slate-50 p-3 text-sm">
          {!ok ? (
            <span className="text-muted">Choose a period and at least one kind of document.</span>
          ) : preview.isLoading ? (
            <span className="text-muted">Counting…</span>
          ) : preview.data?.vouchers ? (
            <ul className="space-y-1">
              {preview.data.byType.map((t) => (
                <li key={t.type} className="flex justify-between"><span>{t.type}: {t.count}</span><span className="num">{formatMoney(t.amount)}</span></li>
              ))}
              <li className="pt-1 text-xs text-muted">{preview.data.parties} party ledger(s). Ledger names can be changed in Settings → Tally ledgers.</li>
            </ul>
          ) : (
            <span className="text-muted">No approved documents in this period.</span>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function PayablesOverview() {
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const navigate = useNavigate();
  const [tally, setTally] = useState(false);
  const q = useQuery({ queryKey: ['p', 'report', 'ap-aging', projectId], queryFn: () => api.get<ReportResult>(`/projects/${projectId}/reports/ap-aging`) });
  const cur = project?.currency;
  if (!can('payable.view')) return <PermissionDenied />;
  const buckets = ['Current', '1–30', '31–60', '61–90', '90+'].map((b) => ({ b, v: (q.data?.rows ?? []).filter((r) => r.bucket === b).reduce((a, r) => a + Number(r.outstanding), 0) }));
  return (
    <>
      <PageHeader
        title="Accounts payable"
        subtitle="Approved supplier invoices and certified contractor bills awaiting payment. Approving an invoice is not payment; payments never change cost."
        actions={
          <>
            <Button variant="outline" icon={<FileDown className="h-4 w-4" />} onClick={() => setTally(true)}>Export to Tally</Button>
            {can('payable.manage') && <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/payables/invoices/new')}>Record invoice</Button>}
            {can('payable.manage') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/payables/payments/new')}>New payment</Button>}
          </>
        }
      />
      {tally && <TallyExportDialog open={tally} onOpenChange={setTally} />}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <KpiCard label="Total outstanding" value={formatMoneyCompact(q.data?.totals?.outstanding ?? '0', cur)} />
        {buckets.map((b) => (
          <KpiCard key={b.b} label={b.b === 'Current' ? 'Not yet due' : `${b.b} days overdue`} value={formatMoneyCompact(String(b.v), cur)} tone={b.b === '90+' && b.v > 0 ? 'danger' : b.b !== 'Current' && b.v > 0 ? 'warning' : 'neutral'} />
        ))}
      </div>
      <Card bodyClassName="p-0" title="Payables aging">
        {q.isLoading ? (
          <LoadingBlock rows={4} />
        ) : (
          <DataTable
            rows={q.data?.rows}
            rowKey={(r) => String(r.document)}
            columns={[
              { key: 'type', header: 'Type', cell: (r) => String(r.type) },
              { key: 'party', header: 'Party', cell: (r) => String(r.party) },
              { key: 'document', header: 'Document', cell: (r) => String(r.document) },
              { key: 'due', header: 'Due', cell: (r) => formatDate(String(r.dueDate ?? '')) },
              { key: 'days', header: 'Days overdue', align: 'right', cell: (r) => <span className={Number(r.days) > 30 ? 'font-semibold text-red-600' : ''}>{String(r.days)}</span> },
              { key: 'out', header: 'Outstanding', align: 'right', cell: (r) => formatMoneyShort(String(r.outstanding), cur) },
            ]}
            empty={{ title: 'Nothing outstanding' }}
          />
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        See also <Link className="text-brand-600 hover:underline" to="/reports?r=po-grn-invoice">PO–GRN–invoice reconciliation</Link> and <Link className="text-brand-600 hover:underline" to="/reports?r=certified-vs-paid">certified vs paid</Link>.
      </p>
    </>
  );
}

interface OpenLine {
  id: string;
  lineNo: number;
  description: string;
  qty: string;
  rate: string;
  taxRate: string;
  costCodeId: string;
  invoiceableQty: string;
  receivedQty: string;
  invoicedQty: string;
}

/** Supplier invoice entry. Selecting a PO pre-fills lines with received-but-not-invoiced quantities at PO rates. */
export function InvoiceNewPage() {
  const projectId = useProjectId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [poId, setPoId] = useState<string | null>(params.get('poId'));
  const [nonPo, setNonPo] = useState(false);
  const po = useQuery({ queryKey: ['p', 'rec', 'purchaseOrders', poId], queryFn: () => api.get<Rec>(`/projects/${projectId}/r/purchaseOrders/${poId}`), enabled: !!poId });
  const lines = useQuery({ queryKey: ['p', 'po-open', poId], queryFn: () => api.get<OpenLine[]>(`/projects/${projectId}/procurement/po/${poId}/open-lines`), enabled: !!poId });
  const initial = useMemo(() => {
    if (!po.data || !lines.data) return null;
    const open = lines.data.filter((l) => Number(l.invoiceableQty) > 0);
    return {
      supplierId: po.data.supplierId as string,
      poId: po.data.id,
      invoiceDate: todayIso(),
      lines: (open.length ? open : lines.data).map((l) => ({ poLineId: l.id, description: l.description, qty: open.length ? l.invoiceableQty : '', rate: l.rate, taxRate: l.taxRate, costCodeId: l.costCodeId, _labels: { poLineId: `#${l.lineNo} ${l.description}` } })),
    };
  }, [po.data, lines.data]);
  if (!can('payable.manage')) return <Page><PermissionDenied /></Page>;
  const def = RESOURCES.supplierInvoices;
  const submit = async (body: Record<string, unknown>) => {
    const rec = await api.post<Rec>(`/projects/${projectId}/r/supplierInvoices`, body);
    toast.success(`Invoice ${String(rec.number)} saved`);
    void qc.invalidateQueries({ queryKey: ['p'] });
    navigate(`/payables/invoices/${rec.id}`, { replace: true });
  };
  return (
    <Page className="max-w-5xl">
      <PageHeader breadcrumbs={[{ label: 'Supplier invoices', to: '/payables/invoices' }, { label: 'New' }]} title="Record supplier invoice" subtitle="PO-backed invoices are three-way matched against the PO and goods receipts when submitted." />
      <Card>
        {!poId && !nonPo ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="PO" help="Approved or partially received POs">
              <RefSelect source="purchaseOrders" value={poId} onChange={setPoId} params={{ status: 'APPROVED,PARTIALLY_RECEIVED,RECEIVED' }} />
            </Field>
            <div className="flex items-end">
              <Button variant="outline" onClick={() => setNonPo(true)}>Invoice without a PO</Button>
            </div>
          </div>
        ) : nonPo ? (
          <ResourceForm def={def} mode="create" draftKey={`${projectId}:invoice:nonpo`} hideFields={['poId']} initial={{ invoiceDate: todayIso() }} onCancel={() => navigate('/payables/invoices')} onSubmit={submit} />
        ) : !initial ? (
          <LoadingBlock rows={4} />
        ) : (
          <ResourceForm def={def} mode="create" initial={initial} lockedFields={['supplierId', 'poId']} refParams={(field) => (field === 'poLineId' ? { poId: poId ?? undefined } : undefined)} onCancel={() => navigate('/payables/invoices')} onSubmit={submit} />
        )}
      </Card>
    </Page>
  );
}

interface Outstanding {
  kind: 'supplierInvoiceId' | 'contractorBillId' | 'clientBillId' | 'expenseId';
  id: string;
  number: string;
  ref: string | null;
  dueDate: string | null;
  total: string;
  outstanding: string;
}

export function PaymentNewPage() {
  const projectId = useProjectId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can, project } = useAuth();
  // Opened from a certified bill ("Record payment"): payee and that bill come pre-filled.
  const [params] = useSearchParams();
  // A receipt is from the project's client unless another is chosen.
  const [f, setF] = useState({ direction: params.get('direction') === 'IN' ? 'IN' : 'OUT', partyId: params.get('party') || (params.get('direction') === 'IN' ? project?.clientId ?? null : null), date: todayIso(), method: 'BANK_TRANSFER', reference: '', remarks: '' });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [prefilled, setPrefilled] = useState(false);
  const [retention, setRetention] = useState<Record<string, boolean>>({});
  const docs = useQuery({ queryKey: ['p', 'outstanding', projectId, f.direction, f.partyId], queryFn: () => api.get<Outstanding[]>(`/projects/${projectId}/billing/outstanding`, { direction: f.direction, partyId: f.partyId ?? '' }), enabled: f.direction === 'IN' || !!f.partyId });
  // Opened from one bill ("Record payment") or several ticked in a list ("Pay"): each comes filled with what is still due.
  useEffect(() => {
    const wanted = (params.get('doc') ?? '').split(',').filter(Boolean);
    const rows = docs.data?.filter((d) => wanted.includes(d.id)) ?? [];
    if (prefilled || !rows.length) return;
    setAlloc(Object.fromEntries(rows.map((r) => [r.id, r.outstanding])));
    setPrefilled(true);
  }, [docs.data, params, prefilled]);
  const total = Object.values(alloc).reduce((a, v) => a + Number(v || 0), 0);
  const save = useMutation({
    mutationFn: () =>
      api.post<Rec>(`/projects/${projectId}/r/payments`, {
        direction: f.direction,
        partyId: f.partyId,
        date: f.date,
        method: f.method,
        reference: f.reference || undefined,
        remarks: f.remarks || undefined,
        allocations: (docs.data ?? []).filter((d) => Number(alloc[d.id] || 0) > 0).map((d) => ({ [d.kind]: d.id, amount: Number(alloc[d.id]).toFixed(2), retentionRelease: !!retention[d.id] })),
      }),
    onSuccess: (rec) => {
      toast.success(`${f.direction === 'IN' ? 'Receipt' : 'Payment'} ${String(rec.number)} saved as draft`);
      void qc.invalidateQueries({ queryKey: ['p'] });
      navigate(`/payables/payments/${rec.id}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!can('payable.manage')) return <Page><PermissionDenied /></Page>;
  const cur = project?.currency;
  return (
    <Page className="max-w-5xl">
      <PageHeader breadcrumbs={[{ label: 'Payments & receipts', to: '/payables/payments' }, { label: 'New' }]} title={f.direction === 'IN' ? 'Record client receipt' : 'New payment'} subtitle="Allocate against approved invoices, certified bills or approved expenses. The voucher goes through finance approval before balances change." />
      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Direction" required>
            <Select options={[{ value: 'OUT', label: 'Payment to supplier / contractor' }, { value: 'IN', label: 'Receipt from client' }]} value={f.direction} onChange={(e) => { setF({ ...f, direction: e.target.value, partyId: e.target.value === 'IN' ? project?.clientId ?? null : null }); setAlloc({}); }} />
          </Field>
          <Field label={f.direction === 'IN' ? 'Client' : 'Payee'} required>
            <RefSelect source={f.direction === 'IN' ? 'clients' : 'parties'} value={f.partyId} onChange={(v) => { setF({ ...f, partyId: v }); setAlloc({}); }} />
          </Field>
          <Field label="Date" required>
            <Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Field>
          <Field label="Method">
            <Select options={['BANK_TRANSFER', 'CHEQUE', 'CASH', 'CARD', 'OTHER']} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} />
          </Field>
          <Field label="Bank / cheque reference">
            <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          </Field>
          <Field label="Remarks">
            <Textarea rows={1} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
          </Field>
        </div>
        <h3 className="mb-2 mt-6 text-sm font-semibold">Allocate to open documents</h3>
        {docs.isLoading && <LoadingBlock rows={3} />}
        {(f.direction === 'IN' || f.partyId) && (
          <DataTable
            rows={docs.data}
            rowKey={(r) => r.id}
            empty={{ title: 'No open documents for this party', description: 'Only approved invoices, certified bills and approved expenses can be paid.' }}
            columns={[
              { key: 'doc', header: 'Document', cell: (r) => <span><span className="block font-medium">{r.number}</span><span className="text-xs text-muted">{r.ref}</span></span> },
              { key: 'kind', header: 'Type', cell: (r) => ({ supplierInvoiceId: 'Supplier invoice', contractorBillId: 'Contractor bill', clientBillId: 'Client bill', expenseId: 'Expense' })[r.kind] },
              { key: 'due', header: 'Due', cell: (r) => formatDate(r.dueDate) },
              { key: 'out', header: 'Outstanding', align: 'right', cell: (r) => formatMoneyShort(r.outstanding, cur) },
              {
                key: 'amt',
                header: 'Pay now',
                align: 'right',
                cell: (r) => (
                  <span className="flex items-center justify-end gap-2">
                    <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setAlloc({ ...alloc, [r.id]: r.outstanding })}>Full</button>
                    <Input className="num h-8 w-32" inputMode="decimal" aria-label={`Amount for ${r.number}`} value={alloc[r.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [r.id]: e.target.value })} />
                  </span>
                ),
              },
              ...(f.direction === 'OUT' ? [{ key: 'ret', header: 'Retention release', cell: (r: Outstanding) => (r.kind === 'contractorBillId' ? <input type="checkbox" aria-label="Retention release" checked={!!retention[r.id]} onChange={(e) => setRetention({ ...retention, [r.id]: e.target.checked })} /> : null) }] : []),
            ]}
          />
        )}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm">
            Total <strong className="tabular-nums">{formatMoney(String(total), cur)}</strong>
          </span>
          <Button variant="outline" onClick={() => navigate('/payables/payments')}>Cancel</Button>
          <Button loading={save.isPending} disabled={!f.partyId || total <= 0} onClick={() => save.mutate()}>Save draft</Button>
        </div>
      </Card>
    </Page>
  );
}

interface Gstr2bResult {
  sheet: string;
  from?: string;
  to?: string;
  portalRows: number;
  booksRows: number;
  withoutGstin: number;
  summary: { matched: number; amountDiffers: number; notIn2b: number; notInBooks: number; itcAtRisk: number };
  results: Array<{
    status: 'MATCHED' | 'AMOUNT_DIFFERS' | 'NOT_IN_2B' | 'NOT_IN_BOOKS';
    taxDiff?: number;
    book?: { number: string; projectCode: string; supplierName: string; supplierGstin: string | null; invoiceNo: string; invoiceDate: string | null; tax: number; total: number };
    portal?: { gstin: string; name: string; invoiceNo: string; invoiceDate: string | null; tax: number; invoiceValue: number };
  }>;
}

const MATCH_LABEL: Record<string, { label: string; tone: string }> = {
  MATCHED: { label: 'Matched', tone: 'bg-emerald-50 text-emerald-800' },
  AMOUNT_DIFFERS: { label: 'Tax differs', tone: 'bg-amber-50 text-amber-900' },
  NOT_IN_2B: { label: 'Not in GSTR-2B', tone: 'bg-red-50 text-red-800' },
  NOT_IN_BOOKS: { label: 'Not in our books', tone: 'bg-slate-100 text-slate-700' },
};

/** Upload GSTR-2B from the GST portal and see which supplier invoices the input tax credit is safe for. */
export function Gstr2bPage() {
  const { can } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filter, setFilter] = useState('');
  const run = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('file', file!);
      if (from) fd.append('from', from);
      if (to) fd.append('to', to);
      return api.upload<Gstr2bResult>('/gst/gstr2b', fd);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!can('payable.view')) return <PermissionDenied />;
  const r = run.data;
  const rows = (r?.results ?? []).filter((x) => !filter || x.status === filter);
  return (
    <>
      <PageHeader title="GSTR-2B match" subtitle="Upload GSTR-2B (Excel from the GST portal → Returns → GSTR-2B → Download). Its B2B invoices are matched with approved supplier invoices on your projects by supplier GSTIN and invoice number." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="GSTR-2B Excel" htmlFor="g2b-file"><input id="g2b-file" type="file" accept=".xlsx" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          <Field label="Invoices from (optional)" htmlFor="g2b-from"><Input id="g2b-from" type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="to" htmlFor="g2b-to"><Input id="g2b-to" type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button loading={run.isPending} disabled={!file} onClick={() => run.mutate()}>Match</Button>
        </div>
        <p className="mt-2 text-xs text-muted">Without dates, the period of the GSTR-2B invoices is used. Suppliers need their GSTIN on the party record to be matched.</p>
      </Card>
      {r && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            <KpiCard label="Matched" value={String(r.summary.matched)} tone="success" />
            <KpiCard label="Tax differs" value={String(r.summary.amountDiffers)} tone={r.summary.amountDiffers ? 'warning' : 'neutral'} />
            <KpiCard label="Not in GSTR-2B" value={String(r.summary.notIn2b)} tone={r.summary.notIn2b ? 'danger' : 'neutral'} />
            <KpiCard label="Not in our books" value={String(r.summary.notInBooks)} />
            <KpiCard label="Input credit at risk" value={formatMoney(String(r.summary.itcAtRisk))} tone={r.summary.itcAtRisk ? 'danger' : 'neutral'} />
          </div>
          {r.withoutGstin > 0 && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{r.withoutGstin} supplier invoice(s) are from suppliers without a GSTIN on record, so they cannot match.</p>}
          <Card bodyClassName="p-0" title={`${r.portalRows} GSTR-2B line(s) on sheet "${r.sheet}" · ${r.booksRows} supplier invoice(s) ${r.from ?? ''} to ${r.to ?? ''}`} actions={<Select aria-label="Show" options={[{ value: '', label: 'All' }, ...Object.entries(MATCH_LABEL).map(([value, v]) => ({ value, label: v.label }))]} value={filter} onChange={(e) => setFilter(e.target.value)} />}>
            <DataTable
              rows={rows.map((x, i) => ({ ...x, id: String(i) }))}
              rowKey={(x) => x.id}
              columns={[
                { key: 's', header: 'Result', cell: (x) => <span className={`rounded px-2 py-0.5 text-xs font-medium ${MATCH_LABEL[x.status].tone}`}>{MATCH_LABEL[x.status].label}</span> },
                { key: 'sup', header: 'Supplier', cell: (x) => <span>{x.book?.supplierName ?? x.portal?.name}<span className="block font-mono text-xs text-muted">{x.book?.supplierGstin ?? x.portal?.gstin}</span></span> },
                { key: 'inv', header: 'Invoice', cell: (x) => <span>{x.book?.invoiceNo ?? x.portal?.invoiceNo}<span className="block text-xs text-muted">{formatDate(x.book?.invoiceDate ?? x.portal?.invoiceDate)}</span></span> },
                { key: 'doc', header: 'Our record', cell: (x) => (x.book ? `${x.book.projectCode} · ${x.book.number}` : '—') },
                { key: 'tb', header: 'Tax in books', align: 'right', cell: (x) => (x.book ? formatMoney(String(x.book.tax)) : '—') },
                { key: 'tp', header: 'Tax in 2B', align: 'right', cell: (x) => (x.portal ? formatMoney(String(x.portal.tax)) : '—') },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}

interface ReconPayment { id: string; number: string; project: string; party: string; direction: string; date: string | null; amount: string; reference: string | null; method: string }
interface ReconLine { id: string; date: string | null; description: string; reference: string | null; debit: string; credit: string; balance: string | null; matchMethod: string | null; payment: ReconPayment | null }
interface Recon {
  summary: { lines: number; matched: number; unmatchedLines: number; unmatchedDebits: string; unmatchedCredits: string; paymentsNotInBank: number; closingBalance: string | null };
  lines: ReconLine[];
  openPayments: ReconPayment[];
}

/** Bank reconciliation: upload the bank statement; lines are matched with approved payments and receipts. */
export function BankReconPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ['bank', 'accounts'], queryFn: () => api.get<Array<{ account: string; lines: number; lastDate: string | null }>>('/bank/accounts') });
  const [account, setAccount] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const acct = account || accounts.data?.[0]?.account || '';
  const recon = useQuery({ queryKey: ['bank', 'recon', acct, from, to], queryFn: () => api.get<Recon>('/bank/reconciliation', { account: acct, from: from || undefined, to: to || undefined }), enabled: !!acct });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['bank'] });
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('account', acct);
      fd.append('file', file!);
      return api.upload<{ read: number; added: number; duplicates: number; matched: number }>('/bank/statements', fd);
    },
    onSuccess: (r) => { toast.success(`${r.added} new line(s), ${r.matched} matched automatically${r.duplicates ? `, ${r.duplicates} already uploaded` : ''}`); setFile(null); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const match = useMutation({ mutationFn: ({ line, paymentId }: { line: string; paymentId: string }) => api.post(`/bank/lines/${line}/match`, { paymentId }), onSuccess: () => { toast.success('Matched'); refresh(); }, onError: (e: Error) => toast.error(e.message) });
  const unmatch = useMutation({ mutationFn: (line: string) => api.post(`/bank/lines/${line}/unmatch`), onSuccess: refresh, onError: (e: Error) => toast.error(e.message) });
  if (!can('payable.view')) return <PermissionDenied />;
  const r = recon.data;
  const manage = can('payable.manage');
  const candidates = (l: ReconLine) => (r?.openPayments ?? []).filter((p) => (Number(l.debit) > 0 ? p.direction === 'OUT' && Number(p.amount) === Number(l.debit) : p.direction === 'IN' && Number(p.amount) === Number(l.credit)));
  const unmatched = (r?.lines ?? []).filter((l) => !l.payment);
  const matched = (r?.lines ?? []).filter((l) => l.payment);
  return (
    <>
      <PageHeader title="Bank reconciliation" subtitle="Upload the bank statement (Excel or CSV from net banking). Each line is matched with an approved payment or receipt by amount, date (within 7 days) and UTR / cheque number." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Bank account" htmlFor="bank-acct" help="A name for the account, e.g. HDFC CA 1234">
            <Input id="bank-acct" list="bank-accounts" className="w-56" value={account || acct} onChange={(e) => setAccount(e.target.value)} />
          </Field>
          <datalist id="bank-accounts">{(accounts.data ?? []).map((a) => <option key={a.account} value={a.account} />)}</datalist>
          {manage && <Field label="Statement file" htmlFor="bank-file"><input id="bank-file" type="file" accept=".xlsx,.csv" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}
          {manage && <Button loading={upload.isPending} disabled={!file || acct.trim().length < 2} onClick={() => upload.mutate()}>Upload & match</Button>}
          <Field label="From" htmlFor="bank-from"><Input id="bank-from" type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To" htmlFor="bank-to"><Input id="bank-to" type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <p className="mt-2 text-xs text-muted">Uploading an overlapping statement again is safe: lines already uploaded are skipped.</p>
      </Card>
      {recon.isLoading && <LoadingBlock rows={4} />}
      {r && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            <KpiCard label="Bank lines" value={String(r.summary.lines)} />
            <KpiCard label="Matched" value={String(r.summary.matched)} tone="success" />
            <KpiCard label="Bank lines not in books" value={String(r.summary.unmatchedLines)} tone={r.summary.unmatchedLines ? 'warning' : 'neutral'} />
            <KpiCard label="Payments not in bank" value={String(r.summary.paymentsNotInBank)} tone={r.summary.paymentsNotInBank ? 'warning' : 'neutral'} />
            <KpiCard label="Closing balance (bank)" value={r.summary.closingBalance ? formatMoney(r.summary.closingBalance) : '—'} />
          </div>
          <Card bodyClassName="p-0" className="mb-4" title={`Bank lines not matched (${unmatched.length})`} subtitle="Bank charges, interest and entries not yet recorded show here. Match one with a payment or receipt of the same amount.">
            <DataTable
              rows={unmatched}
              rowKey={(l) => l.id}
              empty={{ title: 'Every bank line is matched.' }}
              columns={[
                { key: 'd', header: 'Date', cell: (l) => formatDate(l.date) },
                { key: 'n', header: 'Description', cell: (l) => <span className="text-sm">{l.description}{l.reference && <span className="block text-xs text-muted">Ref {l.reference}</span>}</span> },
                { key: 'w', header: 'Withdrawal', align: 'right', cell: (l) => (Number(l.debit) ? formatMoney(l.debit) : '') },
                { key: 'p', header: 'Deposit', align: 'right', cell: (l) => (Number(l.credit) ? formatMoney(l.credit) : '') },
                {
                  key: 'm',
                  header: 'Match with',
                  cell: (l) => {
                    const c = candidates(l);
                    if (!manage) return null;
                    if (!c.length) return <span className="text-xs text-muted">No payment of this amount</span>;
                    return <Select aria-label="Match with payment" options={[{ value: '', label: 'Choose…' }, ...c.map((p) => ({ value: p.id, label: `${p.number} · ${p.party} · ${formatDate(p.date)}` }))]} value="" onChange={(e) => e.target.value && match.mutate({ line: l.id, paymentId: e.target.value })} />;
                  },
                },
              ]}
            />
          </Card>
          <Card bodyClassName="p-0" className="mb-4" title={`Payments and receipts not in the bank (${r.openPayments.length})`} subtitle="Approved in the system but not on the statement yet: cheques not presented, or entries to check.">
            <DataTable
              rows={r.openPayments}
              rowKey={(p) => p.id}
              empty={{ title: 'Nothing outstanding.' }}
              columns={[
                { key: 'n', header: 'Voucher', cell: (p) => `${p.project} · ${p.number}` },
                { key: 'd', header: 'Date', cell: (p) => formatDate(p.date) },
                { key: 'p', header: 'Party', cell: (p) => p.party },
                { key: 'r', header: 'Reference', cell: (p) => p.reference ?? '—' },
                { key: 'a', header: 'Amount', align: 'right', cell: (p) => `${p.direction === 'IN' ? '+' : '−'}${formatMoney(p.amount)}` },
              ]}
            />
          </Card>
          <Card bodyClassName="p-0" title={`Matched (${matched.length})`}>
            <DataTable
              rows={matched}
              rowKey={(l) => l.id}
              columns={[
                { key: 'd', header: 'Date', cell: (l) => formatDate(l.date) },
                { key: 'n', header: 'Bank description', cell: (l) => l.description },
                { key: 'a', header: 'Amount', align: 'right', cell: (l) => formatMoney(Number(l.debit) ? l.debit : l.credit) },
                { key: 'p', header: 'Payment', cell: (l) => <span>{l.payment!.project} · {l.payment!.number}<span className="block text-xs text-muted">{l.payment!.party} · {l.matchMethod === 'AUTO' ? 'matched automatically' : 'matched by hand'}</span></span> },
                { key: 'u', header: '', cell: (l) => (manage ? <Button variant="ghost" size="sm" onClick={() => unmatch.mutate(l.id)}>Unmatch</Button> : null) },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
