import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Award, Camera, Plus, Trophy } from 'lucide-react';
import { RESOURCES } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDate, formatMoney, formatQty, todayIso } from '../../lib/format';
import { shrinkImage } from '../../lib/images';
import { Badge, Button, Card, Checkbox, Dialog, ErrorState, Field, Input, LoadingBlock, PermissionDenied, Select, StatusBadge, Textarea, cx } from '../../components/ui';
import { DataTable } from '../../components/data/DataTable';
import { RefSelect } from '../../components/forms/RefSelect';
import { ResourceForm } from '../../components/forms/ResourceForm';
import { Page, PageHeader } from '../../components/layout/AppShell';
import type { Rec } from '../resources/ResourceViews';
import { SupplierGrade, type SupplierRatingRow } from '../materials/SupplierRatingPage';

interface RfqRow {
  id: string;
  number: string;
  title: string;
  dueDate: string;
  status: string;
  prNumber: string | null;
  quotationCount: number;
  supplierIds: string[];
}

export function RfqListPage() {
  const projectId = useProjectId();
  const { can } = useAuth();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['p', 'rfqs', projectId], queryFn: () => api.get<RfqRow[]>(`/projects/${projectId}/procurement/rfqs`) });
  if (!can('procurement.view')) return <Page><PermissionDenied /></Page>;
  return (
    <Page>
      <PageHeader title="RFQ & quotation comparison" subtitle="Raise an RFQ from an approved purchase requisition (PR → Raise RFQ), record supplier quotations, compare and award with a justification." />
      <Card bodyClassName="p-0">
        <DataTable
          rows={q.data}
          loading={q.isLoading}
          error={q.error}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/procurement/rfq/${r.id}`)}
          empty={{ title: 'No RFQs yet', description: 'Open an approved PR and choose “Raise RFQ”.' }}
          columns={[
            { key: 'n', header: 'RFQ', cell: (r) => <span className="font-medium text-navy-800">{r.number}</span> },
            { key: 't', header: 'Title', cell: (r) => r.title },
            { key: 'pr', header: 'PR', cell: (r) => r.prNumber },
            { key: 'due', header: 'Due', cell: (r) => formatDate(r.dueDate) },
            { key: 'q', header: 'Quotations', align: 'right', cell: (r) => `${r.quotationCount} / ${r.supplierIds.length}` },
            { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      </Card>
    </Page>
  );
}

interface RfqDetail {
  id: string;
  number: string;
  title: string;
  status: string;
  dueDate: string;
  selectionJustification: string | null;
  selectedQuotationId: string | null;
  lowestQuotationId: string | null;
  pr: { id: string; number: string; lines: Array<{ id: string; materialName: string; materialCode: string; qty: string; unit: string; estimatedRate: string }> };
  suppliers: Array<{ id: string; name: string; quoted: boolean }>;
  quotations: Array<{ id: string; supplierId: string; supplierName: string; quoteRef: string | null; total: string; subtotal: string; taxAmount: string; deliveryDays: number | null; paymentTerms: string | null; validityDays: number | null; technicalScore: string | null; technicallyAccepted: boolean; isLowest: boolean; rating: Pick<SupplierRatingRow, 'grade' | 'score'> | null; remarks: string | null; lines: Array<{ prLineId: string; rate: string; amount: string }> }>;
}

export function RfqDetailPage() {
  const { id = '' } = useParams();
  const projectId = useProjectId();
  const { can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p', 'rfq', id], queryFn: () => api.get<RfqDetail>(`/projects/${projectId}/procurement/rfqs/${id}`) });
  const [quote, setQuote] = useState<{ supplierId: string; quoteRef: string; quotedAt: string; deliveryDays: string; paymentTerms: string; validityDays: string; taxRate: string; technicalScore: string; technicallyAccepted: boolean; remarks: string; rates: Record<string, string> } | null>(null);
  const [award, setAward] = useState<{ quotationId: string; justification: string } | null>(null);
  const saveQuote = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/procurement/rfqs/${id}/quotations`, {
        supplierId: quote!.supplierId,
        quoteRef: quote!.quoteRef || undefined,
        quotedAt: quote!.quotedAt,
        deliveryDays: quote!.deliveryDays || undefined,
        paymentTerms: quote!.paymentTerms || undefined,
        validityDays: quote!.validityDays || undefined,
        taxRate: (Number(quote!.taxRate || 0) / 100).toFixed(6),
        technicalScore: quote!.technicalScore || undefined,
        technicallyAccepted: quote!.technicallyAccepted,
        remarks: quote!.remarks || undefined,
        lines: Object.entries(quote!.rates).map(([prLineId, rate]) => ({ prLineId, rate })),
      }),
    onSuccess: () => { toast.success('Quotation recorded'); setQuote(null); void qc.invalidateQueries({ queryKey: ['p', 'rfq', id] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const awardM = useMutation({ mutationFn: () => api.post<Rec>(`/projects/${projectId}/procurement/rfqs/${id}/award`, award), onSuccess: (po) => { toast.success(`Awarded — draft PO ${String(po.number)} created`); navigate(`/procurement/po/${po.id}`); }, onError: (e: Error) => toast.error(e.message) });
  if (q.isLoading) return <Page><LoadingBlock rows={6} /></Page>;
  if (q.error || !q.data) return <Page><ErrorState error={q.error} /></Page>;
  const r = q.data;
  const editable = ['OPEN', 'EVALUATION'].includes(r.status) && can('procurement.manage');
  return (
    <Page>
      <PageHeader breadcrumbs={[{ label: 'RFQs', to: '/procurement/rfq' }, { label: r.number }]} title={<span className="flex items-center gap-3">{r.number} <StatusBadge status={r.status} /></span>} subtitle={`${r.title} · PR ${r.pr.number} · quotations due ${formatDate(r.dueDate)}`} actions={editable && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setQuote({ supplierId: r.suppliers.find((s) => !s.quoted)?.id ?? r.suppliers[0].id, quoteRef: '', quotedAt: todayIso(), deliveryDays: '', paymentTerms: '', validityDays: '30', taxRate: '18', technicalScore: '', technicallyAccepted: true, remarks: '', rates: Object.fromEntries(r.pr.lines.map((l) => [l.id, ''])) })}>Record quotation</Button>} />
      {r.selectionJustification && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900"><Trophy className="mr-1 inline h-4 w-4" />Awarded: {r.selectionJustification}</p>}
      <Card title="Commercial comparison" bodyClassName="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-muted">
            <tr>
              <th className="px-3 py-2 text-left">Item</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Estimate</th>
              {r.quotations.map((qt) => (
                <th key={qt.id} className={cx('px-3 py-2 text-right', qt.isLowest && 'bg-emerald-50 text-emerald-800')}>
                  {qt.supplierName}
                  {qt.isLowest && <Badge tone="success" className="ml-1">Lowest</Badge>}
                  <span className="mt-1 block font-normal" title="Supplier rating across your projects (Materials → Supplier rating)">
                    <SupplierGrade rating={qt.rating} />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.pr.lines.map((l) => (
              <tr key={l.id} className="border-t border-line">
                <td className="px-3 py-2">{l.materialCode} {l.materialName}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.qty)} {l.unit}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(l.estimatedRate)}</td>
                {r.quotations.map((qt) => {
                  const ql = qt.lines.find((x) => x.prLineId === l.id);
                  const best = Math.min(...r.quotations.map((x) => Number(x.lines.find((y) => y.prLineId === l.id)?.rate ?? Infinity)));
                  return (
                    <td key={qt.id} className={cx('px-3 py-2 text-right tabular-nums', ql && Number(ql.rate) === best && 'font-semibold text-emerald-700')}>
                      {ql ? formatMoney(ql.rate) : '—'}
                    </td>
                  );
                })}
              </tr>
            ))}
            {[
              ['Net', (qt: RfqDetail['quotations'][number]) => formatMoney(qt.subtotal)],
              ['Tax', (qt: RfqDetail['quotations'][number]) => formatMoney(qt.taxAmount)],
              ['Total', (qt: RfqDetail['quotations'][number]) => <strong>{formatMoney(qt.total)}</strong>],
              ['Delivery (days)', (qt: RfqDetail['quotations'][number]) => qt.deliveryDays ?? '—'],
              ['Payment terms', (qt: RfqDetail['quotations'][number]) => qt.paymentTerms ?? '—'],
              ['Validity (days)', (qt: RfqDetail['quotations'][number]) => qt.validityDays ?? '—'],
              ['Technical', (qt: RfqDetail['quotations'][number]) => (qt.technicallyAccepted ? <Badge tone="success">Accepted {qt.technicalScore ?? ''}</Badge> : <Badge tone="danger">Rejected</Badge>)],
            ].map(([label, fn]) => (
              <tr key={label as string} className="border-t border-line bg-slate-50/50">
                <td className="px-3 py-2 font-medium" colSpan={3}>{label as string}</td>
                {r.quotations.map((qt) => <td key={qt.id} className="px-3 py-2 text-right tabular-nums">{(fn as (q: RfqDetail['quotations'][number]) => React.ReactNode)(qt)}</td>)}
              </tr>
            ))}
            {editable && r.quotations.length > 0 && (
              <tr className="border-t border-line">
                <td colSpan={3} />
                {r.quotations.map((qt) => (
                  <td key={qt.id} className="px-3 py-2 text-right">
                    <Button size="sm" variant={qt.isLowest ? 'success' : 'outline'} disabled={!qt.technicallyAccepted} icon={<Award className="h-4 w-4" />} onClick={() => setAward({ quotationId: qt.id, justification: qt.isLowest ? 'Lowest technically acceptable quotation.' : '' })}>Award</Button>
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
        {r.quotations.length === 0 && <p className="p-4 text-sm text-muted">No quotations recorded yet.</p>}
      </Card>
      <Card className="mt-4" title="Invited suppliers">
        <ul className="flex flex-wrap gap-2">{r.suppliers.map((s) => <Badge key={s.id} tone={s.quoted ? 'success' : 'neutral'}>{s.name}{s.quoted ? ' — quoted' : ' — awaiting'}</Badge>)}</ul>
      </Card>
      <Dialog open={!!quote} onOpenChange={(o) => !o && setQuote(null)} size="lg" title="Record quotation" footer={<Button loading={saveQuote.isPending} disabled={!quote || Object.values(quote.rates).some((v) => !v)} onClick={() => saveQuote.mutate()}>Save quotation</Button>}>
        {quote && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Supplier" className="sm:col-span-2">
              <Select options={r.suppliers.map((s) => ({ value: s.id, label: s.name }))} value={quote.supplierId} onChange={(e) => setQuote({ ...quote, supplierId: e.target.value })} />
            </Field>
            <Field label="Quotation ref"><Input value={quote.quoteRef} onChange={(e) => setQuote({ ...quote, quoteRef: e.target.value })} /></Field>
            <Field label="Quotation date"><Input type="date" value={quote.quotedAt} onChange={(e) => setQuote({ ...quote, quotedAt: e.target.value })} /></Field>
            <Field label="Delivery (days)"><Input inputMode="numeric" value={quote.deliveryDays} onChange={(e) => setQuote({ ...quote, deliveryDays: e.target.value })} /></Field>
            <Field label="Validity (days)"><Input inputMode="numeric" value={quote.validityDays} onChange={(e) => setQuote({ ...quote, validityDays: e.target.value })} /></Field>
            <Field label="Payment terms"><Input value={quote.paymentTerms} onChange={(e) => setQuote({ ...quote, paymentTerms: e.target.value })} /></Field>
            <Field label="Tax rate (%)"><Input inputMode="decimal" value={quote.taxRate} onChange={(e) => setQuote({ ...quote, taxRate: e.target.value })} /></Field>
            <Field label="Technical score"><Input inputMode="decimal" value={quote.technicalScore} onChange={(e) => setQuote({ ...quote, technicalScore: e.target.value })} /></Field>
            <div className="flex items-end pb-2 sm:col-span-3"><Checkbox label="Technically acceptable" checked={quote.technicallyAccepted} onChange={(e) => setQuote({ ...quote, technicallyAccepted: e.target.checked })} /></div>
            {r.pr.lines.map((l) => (
              <Field key={l.id} label={`Rate — ${l.materialName} (${formatQty(l.qty)} ${l.unit})`} required className="sm:col-span-3">
                <Input inputMode="decimal" value={quote.rates[l.id]} onChange={(e) => setQuote({ ...quote, rates: { ...quote.rates, [l.id]: e.target.value } })} />
              </Field>
            ))}
            <Field label="Remarks" className="sm:col-span-3"><Textarea value={quote.remarks} onChange={(e) => setQuote({ ...quote, remarks: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
      <Dialog open={!!award} onOpenChange={(o) => !o && setAward(null)} title="Award RFQ" description="A draft PO is created from the selected quotation and goes through the normal PO approval." footer={<Button loading={awardM.isPending} disabled={(award?.justification.trim().length ?? 0) < 5} onClick={() => awardM.mutate()}>Award & create PO</Button>}>
        <Field label="Selection justification" required>
          <Textarea value={award?.justification ?? ''} onChange={(e) => award && setAward({ ...award, justification: e.target.value })} />
        </Field>
      </Dialog>
    </Page>
  );
}

interface OpenLine {
  id: string;
  lineNo: number;
  description: string;
  unit: string;
  qty: string;
  rate: string;
  pendingQty: string;
}

interface ChallanItem {
  description: string;
  qty: number | null;
  unit: string | null;
}
interface ChallanResult {
  challan: { supplier: string | null; challanNo: string | null; date: string | null; vehicleNo: string | null; poNumber: string | null; items: ChallanItem[]; unreadable: string[] };
  po: { id: string; number: string; supplier: string } | null;
  candidates: Array<{ id: string; number: string; supplier: string; matchedItems: number }>;
  lines: Array<{ poLineId: string; label: string; qty: string | null; pendingQty: string; challanText: string; note?: string }>;
  unmatched: ChallanItem[];
  notes: string[];
}
const itemText = (i: ChallanItem) => `${i.description}${i.qty !== null ? ` — ${i.qty} ${i.unit ?? ''}`.trimEnd() : ''}`;

/**
 * GRN entry: choose an open PO; lines default to the pending quantity, fully accepted.
 * Or photograph the supplier's delivery challan: the PO is found and the lines are filled with the challan quantities.
 */
export function GrnNewPage() {
  const projectId = useProjectId();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [poId, setPoId] = useState<string | null>(params.get('poId'));
  const [read, setRead] = useState<{ result: ChallanResult; photo: File } | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const reader = useQuery({ queryKey: ['p', 'challan-reader', projectId], queryFn: () => api.get<{ configured: boolean }>(`/projects/${projectId}/procurement/grn/challan-reader`) });
  const lines = useQuery({ queryKey: ['p', 'po-open', poId], queryFn: () => api.get<OpenLine[]>(`/projects/${projectId}/procurement/po/${poId}/open-lines`), enabled: !!poId });
  const stores = useQuery({ queryKey: ['p', 'lookup-stores', projectId], queryFn: () => api.get<Array<{ value: string }>>(`/projects/${projectId}/lookups/stores`) });

  const readPhoto = useMutation({
    mutationFn: async (file: File) => {
      const small = await shrinkImage(file, 4.5 * 1024 * 1024);
      const f = new FormData();
      f.append('photo', small);
      if (poId) f.append('poId', poId);
      return { result: await api.upload<ChallanResult>(`/projects/${projectId}/procurement/grn/read-challan`, f), photo: small };
    },
    onSuccess: (r) => {
      if (!r.result.challan.items.length) toast.error('No goods lines could be read from this photo. Try a clearer photo, or fill the GRN by hand.');
      else toast.success(r.result.po ? `Matched to ${r.result.po.number}. Check every quantity against what arrived.` : 'Challan read. Choose the PO it belongs to.');
      setRead(r);
      if (r.result.po) setPoId(r.result.po.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rematch = useMutation({
    mutationFn: (id: string) => api.post<ChallanResult>(`/projects/${projectId}/procurement/grn/match-challan`, { challan: read!.result.challan, poId: id }),
    onSuccess: (result) => {
      setRead((r) => (r ? { ...r, result } : r));
      setPoId(result.po?.id ?? null);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const fromChallan = read && read.result.po && read.result.po.id === poId ? read.result : null;

  const initial = useMemo(() => {
    if (!lines.data) return null;
    const open = lines.data.filter((l) => Number(l.pendingQty) > 0);
    const label = (l: OpenLine) => `#${l.lineNo} ${l.description} (${formatQty(l.qty)} ${l.unit})`;
    const base = { poId, receivedDate: todayIso(), storeId: stores.data?.[0]?.value ?? '', inspectionStatus: 'NOT_REQUIRED' };
    if (fromChallan) {
      const c = fromChallan.challan;
      return {
        ...base,
        deliveryNoteNo: c.challanNo ?? '',
        vehicleNo: c.vehicleNo ?? '',
        remarks: fromChallan.unmatched.length ? `On the challan but not on this PO: ${fromChallan.unmatched.map(itemText).join('; ')}` : '',
        lines: fromChallan.lines.map((l) => ({ poLineId: l.poLineId, receivedQty: l.qty ?? '', acceptedQty: l.qty ?? '', rejectedQty: '0', _labels: { poLineId: open.find((o) => o.id === l.poLineId) ? label(open.find((o) => o.id === l.poLineId)!) : l.label } })),
      };
    }
    return { ...base, lines: open.map((l) => ({ poLineId: l.id, receivedQty: l.pendingQty, acceptedQty: l.pendingQty, rejectedQty: '0', _labels: { poLineId: label(l) } })) };
  }, [lines.data, poId, stores.data, fromChallan]);
  if (!can('receiving.manage')) return <Page><PermissionDenied /></Page>;
  const configured = reader.data?.configured ?? false;
  return (
    <Page className="max-w-5xl">
      <PageHeader
        breadcrumbs={[{ label: 'GRN', to: '/procurement/grn' }, { label: 'New' }]}
        title="Record GRN"
        subtitle="Accepted + rejected must equal received. Approval posts accepted quantities to stock at the PO rate."
        actions={
          <>
            <input
              ref={photoInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              aria-label="Delivery challan photo"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) readPhoto.mutate(f);
              }}
            />
            <Button variant="success" icon={<Camera className="h-4 w-4" />} loading={readPhoto.isPending} disabled={!configured} title={configured ? undefined : 'Needs an Anthropic API key set by the administrator'} onClick={() => photoInput.current?.click()}>
              {readPhoto.isPending ? 'Reading the challan…' : 'Read challan photo'}
            </Button>
          </>
        }
      />
      {!configured && reader.isSuccess && <p className="-mt-3 mb-3 text-xs text-muted">Challan photo reading is switched off: the administrator needs to add an Anthropic API key (ANTHROPIC_API_KEY). Filling the GRN by hand works without it.</p>}
      {read && <ChallanPanel result={read.result} poId={poId} onChoosePo={(id) => rematch.mutate(id)} choosing={rematch.isPending} />}
      <Card>
        <Field label="PO" required className="mb-4 max-w-md">
          <RefSelect source="purchaseOrders" value={poId} onChange={(id) => (read && id ? rematch.mutate(id) : setPoId(id))} params={{ status: 'APPROVED,PARTIALLY_RECEIVED' }} />
        </Field>
        {poId && (!initial ? <LoadingBlock rows={3} /> : initial.lines.length === 0 ? (
          <p className="text-sm text-muted">{fromChallan ? 'None of the challan items match a pending line of this PO. Choose another PO, or remove the photo and fill the GRN by hand.' : 'Everything on this PO has been received.'}</p>
        ) : (
          <ResourceForm
            key={`${poId}:${fromChallan ? 'challan' : 'po'}`}
            def={RESOURCES.grns}
            mode="create"
            initial={initial}
            lockedFields={['poId']}
            hideFields={['poId']}
            refParams={(field) => (field === 'poLineId' ? { poId } : undefined)}
            onCancel={() => navigate('/procurement/grn')}
            onSubmit={async (body) => {
              const rec = await api.post<Rec>(`/projects/${projectId}/r/grns`, { ...body, poId });
              if (fromChallan && read) {
                const f = new FormData();
                f.append('entityType', 'grn');
                f.append('entityId', rec.id);
                f.append('label', `Delivery challan ${fromChallan.challan.challanNo ?? ''}.jpg`.replace(' .jpg', '.jpg'));
                f.append('files', read.photo);
                await api.upload(`/projects/${projectId}/attachments`, f).catch(() => toast.warning('The GRN was saved, but the challan photo could not be stored (file storage may not be set up).'));
              }
              toast.success(`GRN ${String(rec.number)} saved`);
              void qc.invalidateQueries({ queryKey: ['p'] });
              navigate(`/procurement/grn/${rec.id}`, { replace: true });
            }}
          />
        ))}
      </Card>
    </Page>
  );
}

/** What was read from the challan, how it matched the PO, and what needs checking. */
function ChallanPanel({ result, poId, onChoosePo, choosing }: { result: ChallanResult; poId: string | null; onChoosePo: (id: string) => void; choosing: boolean }) {
  const c = result.challan;
  const matched = result.po && result.po.id === poId;
  const facts = [c.supplier && `Supplier: ${c.supplier}`, c.challanNo && `Challan: ${c.challanNo}`, c.date && `Dated ${formatDate(c.date)}`, c.vehicleNo && `Vehicle: ${c.vehicleNo}`, c.poNumber && `PO ref: ${c.poNumber}`].filter(Boolean);
  return (
    <Card className="mb-4">
      <div className="space-y-2 text-sm">
        <p className="font-medium text-ink">
          Read from the challan photo{matched ? ` · matched to ${result.po!.number} (${result.po!.supplier})` : ''}
        </p>
        {!!facts.length && <p className="text-muted">{facts.join(' · ')}</p>}
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Photos can be misread. Count what actually arrived and correct the quantities before saving; reject damaged goods in the Rejected column.</p>
        {result.notes.map((n) => (
          <p key={n} className="text-xs text-amber-800">{n}</p>
        ))}
        {matched &&
          result.lines
            .filter((l) => l.note)
            .map((l) => (
              <p key={l.poLineId} className="text-xs text-amber-800">
                {l.challanText}: {l.note}
              </p>
            ))}
        {!!result.unmatched.length && (
          <div className="text-xs">
            <p className="font-medium text-ink">{matched ? 'On the challan but not matched to this PO' : 'Items on the challan'}:</p>
            <ul className="list-disc pl-5 text-muted">
              {result.unmatched.map((i, k) => (
                <li key={k}>{itemText(i)}</li>
              ))}
            </ul>
          </div>
        )}
        {!!c.unreadable.length && <p className="text-xs text-muted">Could not read: {c.unreadable.join('; ')}</p>}
        {!matched && result.candidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-muted">Which PO is it?</span>
            {result.candidates.map((p) => (
              <Button key={p.id} size="sm" variant="outline" disabled={choosing} onClick={() => onChoosePo(p.id)}>
                {p.number} · {p.supplier}
                {p.matchedItems ? ` · ${p.matchedItems} item${p.matchedItems === 1 ? '' : 's'} match` : ''}
              </Button>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
