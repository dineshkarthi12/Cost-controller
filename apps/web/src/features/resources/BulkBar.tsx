import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BarChart3, CheckCircle2, ChevronDown, Columns3, CornerUpLeft, Download, FileSpreadsheet, FileText, ListChecks, Mail, MoreHorizontal, Send, Share2, Trash2, Ban, Wallet, X, XCircle, ClipboardList, Copy } from 'lucide-react';
import { humanize, lowerLabel, whatsappUrl, type FieldDef, type ResourceDef } from '@toprock/shared';
import { api } from '../../lib/api';
import { tr } from '../../lib/i18n';
import { useAuth } from '../../lib/auth';
import { formatMoney, formatMoneyShort, formatQty, todayIso } from '../../lib/format';
import { Button, Dialog, Field, Input, LoadingBlock, Menu, Select, StatusBadge, Textarea, cx } from '../../components/ui';
import { RefSelect } from '../../components/forms/RefSelect';
import { BulkDecisionDialog, type BulkAction } from '../../components/record/BulkDecision';
import { renderValue, resourcePath } from './ResourceViews';

type Rec = Record<string, any>;
interface Outcome {
  title: string;
  ok: boolean;
  reason?: string;
}

/** Status changes that can be made on many documents at once, per register. */
interface StatusAction {
  label: string;
  perm: string;
  when: (r: Rec) => boolean;
  input?: { label: string; required: boolean };
  run: (projectId: string, r: Rec, value: string) => Promise<unknown>;
}
const STATUS_ACTIONS: Record<string, StatusAction[]> = {
  tasks: [
    { label: 'Mark done', perm: 'task.manage', when: (r) => !['COMPLETED', 'CANCELLED'].includes(r.status), run: (p, r) => api.patch(`/projects/${p}/r/tasks/${r.id}`, { status: 'COMPLETED' }) },
    { label: 'Mark in progress', perm: 'task.manage', when: (r) => !['IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(r.status), run: (p, r) => api.patch(`/projects/${p}/r/tasks/${r.id}`, { status: 'IN_PROGRESS' }) },
  ],
  rfis: [{ label: 'Close', perm: 'rfi.manage', when: (r) => r.status !== 'CLOSED', run: (p, r) => api.patch(`/projects/${p}/r/rfis/${r.id}`, { status: 'CLOSED' }) }],
  transmittals: [{ label: 'Record acknowledgement', perm: 'rfi.manage', when: (r) => r.status === 'SENT', input: { label: 'Acknowledged by', required: true }, run: (p, r, v) => api.post(`/projects/${p}/transmittals/${r.id}/acknowledge`, { acknowledgedBy: v }) }],
  purchaseOrders: [{ label: 'Close / short-close', perm: 'procurement.approve', when: (r) => ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(r.status), input: { label: 'Reason', required: true }, run: (p, r, v) => api.post(`/projects/${p}/procurement/po/${r.id}/close`, { reason: v }) }],
};

/** Registers whose approved documents can be paid together: the party field and the payment allocation kind. */
const PAYABLE: Record<string, { party: string; statuses: string[] }> = {
  supplierInvoices: { party: 'supplierId', statuses: ['APPROVED', 'PARTIALLY_PAID'] },
};

const titleOf = (def: ResourceDef, r: Rec) => String(r.number ?? r[def.titleField] ?? r.id);

async function eachOf(rows: Rec[], def: ResourceDef, fn: (r: Rec) => Promise<unknown>): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const r of rows) {
    try {
      await fn(r);
      out.push({ title: titleOf(def, r), ok: true });
    } catch (e) {
      out.push({ title: titleOf(def, r), ok: false, reason: (e as Error).message });
    }
  }
  return out;
}

/**
 * The bar that appears when documents are ticked in a register: totals, approval, payment, downloads,
 * sharing, follow-up tasks, status changes, comparison and clean-up of drafts.
 */
export function BulkBar({ def, projectId, rows, headMoney, currency, onClear, onCsv }: { def: ResourceDef; projectId: string; rows: Rec[]; headMoney?: FieldDef; currency?: string; onClear: () => void; onCsv: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [decision, setDecision] = useState<BulkAction | null>(null);
  const [dialog, setDialog] = useState<null | 'share' | 'task' | 'compare' | 'summary' | 'delete' | 'cancel' | { status: StatusAction }>(null);
  const [outcome, setOutcome] = useState<{ title: string; results: Outcome[] } | null>(null);
  const ids = rows.map((r) => r.id as string);
  const manage = can(`${def.area}.manage`);
  const done = (title: string, results: Outcome[]) => {
    setOutcome({ title, results });
    setDialog(null);
    void qc.invalidateQueries({ queryKey: ['p'] });
  };

  const canSubmitAll = !!def.workflow && manage && rows.every((r) => ['DRAFT', 'RETURNED'].includes(String(r.status)));
  const bulkSubmit = useMutation({
    mutationFn: () => eachOf(rows, def, (r) => api.post(`${resourcePath(def, projectId, r.id)}/submit`, {})),
    onSuccess: (res) => done('Submit for approval', res),
  });
  const pending = !!def.workflow && rows.some((r) => r.status === 'SUBMITTED');
  const docType = (r: Rec) => (def.model === 'measurement' ? String(r.type) : String(def.docType));
  const pay = PAYABLE[def.key];
  const payableStatus = !!pay && can('payable.manage') && rows.length > 0 && rows.every((r) => pay.statuses.includes(String(r.status)) && r.paymentStatus !== 'PAID');
  const oneParty = !!pay && new Set(rows.map((r) => r[pay.party])).size === 1;
  const download = (kind: 'pdf' | 'xlsx') => {
    window.location.href = api.url(`/projects/${projectId}/selection/${kind}`, { key: def.key, ids: ids.join(',') });
  };
  const statusActions = (STATUS_ACTIONS[def.key] ?? []).filter((a) => can(a.perm) && rows.some(a.when));
  const deletable = !!def.deletable && manage && rows.some((r) => !def.workflow || ['DRAFT', 'RETURNED'].includes(String(r.status)));
  const cancellable = !!def.workflow && manage && rows.some((r) => ['DRAFT', 'RETURNED'].includes(String(r.status)));
  const total = headMoney ? rows.reduce((a, r) => a + (Number(r[headMoney.name]) || 0), 0) : 0;

  const more = [
    { label: 'Share (WhatsApp / email)', icon: <Share2 className="h-4 w-4" />, onSelect: () => setDialog('share') },
    ...(can('task.manage') && def.key !== 'tasks' ? [{ label: 'Follow-up task', icon: <ClipboardList className="h-4 w-4" />, onSelect: () => setDialog('task') }] : []),
    { label: rows.length >= 2 && rows.length <= 4 ? 'Compare side by side' : 'Compare (pick 2 to 4)', icon: <Columns3 className="h-4 w-4" />, disabled: rows.length < 2 || rows.length > 4, onSelect: () => setDialog('compare') },
    { label: 'Summary', icon: <BarChart3 className="h-4 w-4" />, onSelect: () => setDialog('summary') },
    ...statusActions.map((a) => ({ label: a.label, icon: <ListChecks className="h-4 w-4" />, onSelect: () => setDialog({ status: a }) })),
    ...(cancellable || deletable ? ['separator' as const] : []),
    ...(cancellable ? [{ label: 'Cancel drafts', icon: <Ban className="h-4 w-4" />, onSelect: () => setDialog('cancel') }] : []),
    ...(deletable ? [{ label: 'Delete drafts', icon: <Trash2 className="h-4 w-4" />, danger: true, onSelect: () => setDialog('delete') }] : []),
  ];

  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5';
  return (
    <>
      <div className="fixed bottom-24 left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-xl bg-[#0f172a] py-2 ps-3.5 pe-2 text-[12.5px] text-white shadow-[0_14px_30px_-10px_rgba(15,23,42,0.55)] lg:bottom-20" role="toolbar" aria-label="Bulk actions">
        <span className="whitespace-nowrap">
          {rows.length} selected{headMoney ? <> · <b className="tabular-nums">{formatMoneyShort(total, currency)}</b></> : null}
        </span>
        <span className="mx-1 h-5 w-px bg-white/20" aria-hidden />
        {canSubmitAll && (
          <button className={cx(btn, 'bg-white font-semibold text-[#0f172a] hover:bg-slate-100')} disabled={bulkSubmit.isPending} onClick={() => bulkSubmit.mutate()}>
            <Send className="h-3.5 w-3.5" /> Submit for approval
          </button>
        )}
        {pending && (
          <>
            <button className={cx(btn, 'bg-emerald-500 font-semibold hover:bg-emerald-600')} onClick={() => setDecision('approve')}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
            </button>
            <button className={cx(btn, 'bg-white/10 hover:bg-white/20')} onClick={() => setDecision('return')}>
              <CornerUpLeft className="h-3.5 w-3.5" /> Return
            </button>
          </>
        )}
        {payableStatus && (
          <button className={cx(btn, 'bg-emerald-500 font-semibold hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50')} disabled={!oneParty} title={oneParty ? undefined : tr('Pick documents of one supplier to pay them together')} onClick={() => navigate(`/payables/payments/new?party=${rows[0][pay.party]}&doc=${ids.join(',')}`)}>
            <Wallet className="h-3.5 w-3.5" /> Pay
          </button>
        )}
        <Menu
          align="start"
          trigger={
            <button className={cx(btn, 'bg-white/10 hover:bg-white/20')}>
              <Download className="h-3.5 w-3.5" /> Download <ChevronDown className="h-3 w-3" />
            </button>
          }
          items={[
            { label: 'Excel (.xlsx)', icon: <FileSpreadsheet className="h-4 w-4" />, onSelect: () => download('xlsx') },
            { label: 'PDF (one file, letterhead)', icon: <FileText className="h-4 w-4" />, onSelect: () => download('pdf') },
            { label: 'CSV', icon: <Download className="h-4 w-4" />, onSelect: onCsv },
          ]}
        />
        <Menu
          align="start"
          trigger={
            <button className={cx(btn, 'bg-white/10 hover:bg-white/20')} aria-label="More actions">
              <MoreHorizontal className="h-3.5 w-3.5" /> More
            </button>
          }
          items={more}
        />
        <button className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20" aria-label="Clear selection" onClick={onClear}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <BulkDecisionDialog action={decision} count={rows.filter((r) => r.status === 'SUBMITTED').length} payload={{ entities: rows.filter((r) => r.status === 'SUBMITTED').map((r) => ({ docType: docType(r), entityId: r.id })) }} onClose={(changed) => { setDecision(null); if (changed) onClear(); }} />
      {dialog === 'share' && <ShareDialog def={def} projectId={projectId} ids={ids} onClose={() => setDialog(null)} />}
      {dialog === 'task' && <TaskDialog def={def} projectId={projectId} rows={rows} onDone={(r) => done('Follow-up task', r)} onClose={() => setDialog(null)} />}
      {dialog === 'compare' && <CompareDialog def={def} projectId={projectId} ids={ids} currency={currency} onClose={() => setDialog(null)} />}
      {dialog === 'summary' && <SummaryDialog def={def} rows={rows} currency={currency} onClose={() => setDialog(null)} />}
      {(dialog === 'delete' || dialog === 'cancel') && (
        <ReasonRun
          title={dialog === 'delete' ? 'Delete drafts' : 'Cancel drafts'}
          message={dialog === 'delete' ? 'Only drafts are deleted; anything else is left as it is. This cannot be undone.' : 'Drafts and returned documents are cancelled with this reason; anything else is left as it is.'}
          input={dialog === 'cancel' ? { label: 'Reason', required: true } : undefined}
          danger={dialog === 'delete'}
          onRun={async (reason) => {
            const eligible = rows.filter((r) => (dialog === 'delete' ? !def.workflow || ['DRAFT', 'RETURNED'].includes(String(r.status)) : ['DRAFT', 'RETURNED'].includes(String(r.status))));
            const skipped = rows.filter((r) => !eligible.includes(r)).map((r) => ({ title: titleOf(def, r), ok: false, reason: `Not a draft (${humanize(String(r.status)).toLowerCase()})` }));
            const res = await eachOf(eligible, def, (r) => (dialog === 'delete' ? api.del(resourcePath(def, projectId, r.id)) : api.post(`${resourcePath(def, projectId, r.id)}/cancel`, { reason })));
            done(dialog === 'delete' ? 'Delete drafts' : 'Cancel drafts', [...res, ...skipped]);
            onClear();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog && typeof dialog === 'object' && (
        <ReasonRun
          title={dialog.status.label}
          message={`Applied to the selected ${lowerLabel(def.plural)} where it fits; the others are left as they are.`}
          input={dialog.status.input}
          onRun={async (value) => {
            const a = dialog.status;
            const eligible = rows.filter(a.when);
            const skipped = rows.filter((r) => !a.when(r)).map((r) => ({ title: titleOf(def, r), ok: false, reason: `Not possible while ${humanize(String(r.status)).toLowerCase()}` }));
            done(a.label, [...(await eachOf(eligible, def, (r) => a.run(projectId, r, value))), ...skipped]);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {outcome && <OutcomeDialog title={outcome.title} results={outcome.results} onClose={() => setOutcome(null)} />}
    </>
  );
}

function OutcomeDialog({ title, results, onClose }: { title: string; results: Outcome[]; onClose: () => void }) {
  const ok = results.filter((r) => r.ok).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} footer={<Button onClick={onClose}>Close</Button>}>
      <p className="mb-3 flex flex-wrap gap-x-3 text-sm">
        <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" /><span>Done:</span><b>{ok}</b></span>
        {results.length > ok && <span className="inline-flex items-center gap-1 font-medium text-amber-800"><XCircle className="h-4 w-4" /><span>Not done:</span><b>{results.length - ok}</b></span>}
      </p>
      <ul className="max-h-72 divide-y divide-line overflow-auto rounded-lg border border-line text-sm">
        {results.map((r, i) => (
          <li key={i} className="flex items-start gap-2 px-3 py-2">
            {r.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />}
            <span className="min-w-0">
              <span className="block font-medium">{r.title}</span>
              {r.reason && <span className="block text-xs text-muted">{r.reason}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** Confirmation with an optional text (reason, name) before running an action on every selected document. */
function ReasonRun({ title, message, input, danger, onRun, onClose }: { title: string; message: ReactNode; input?: { label: string; required: boolean }; danger?: boolean; onRun: (value: string) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState('');
  const run = useMutation({ mutationFn: () => onRun(value.trim()), onError: (e: Error) => toast.error(e.message) });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={message}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={run.isPending} disabled={!!input?.required && value.trim().length < 2} onClick={() => run.mutate()}>{title}</Button>
        </>
      }
    >
      {input && (
        <Field label={input.label} required={input.required}>
          <Input value={value} onChange={(e) => setValue(e.target.value)} aria-label={input.label} />
        </Field>
      )}
    </Dialog>
  );
}

/** WhatsApp message with a 7-day link to one PDF of the documents, or the PDF by email. */
function ShareDialog({ def, projectId, ids, onClose }: { def: ResourceDef; projectId: string; ids: string[]; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [phone, setPhone] = useState('');
  const [to, setTo] = useState('');
  const share = useMutation({ mutationFn: () => api.post<{ link: string; text: string; email: boolean }>(`/projects/${projectId}/selection/share`, { key: def.key, ids, note: note || undefined }), onError: (e: Error) => toast.error(e.message) });
  const email = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/selection/email`, { key: def.key, ids, note: note || undefined, to: to.split(/[,\s;]+/).filter(Boolean) }),
    onSuccess: () => {
      toast.success('Email sent with the PDF');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Share ${ids.length} ${lowerLabel(def.plural)}`} description="One PDF of the documents on your letterhead. The link opens without signing in for 7 days." footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      <div className="space-y-3">
        <Field label="Note (optional)">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Please confirm delivery dates" aria-label="Note" />
        </Field>
        {!share.data ? (
          <Button icon={<Share2 className="h-4 w-4" />} loading={share.isPending} onClick={() => share.mutate()}>Make the link</Button>
        ) : (
          <>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-50 p-3 text-xs">{share.data.text}</pre>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="WhatsApp number (optional)">
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98xxxxxxxx" inputMode="tel" aria-label="WhatsApp number" />
              </Field>
              <Button variant="success" onClick={() => window.open(whatsappUrl(phone.trim() || null, share.data!.text), '_blank', 'noopener')}>Open WhatsApp</Button>
              <Button variant="outline" icon={<Copy className="h-4 w-4" />} onClick={() => void navigator.clipboard?.writeText(share.data!.text).then(() => toast.success('Copied'))}>Copy</Button>
            </div>
            <div className="border-t border-line pt-3">
              {share.data.email ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Email to" className="min-w-[220px] flex-1">
                    <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com, other@company.com" aria-label="Email to" />
                  </Field>
                  <Button icon={<Mail className="h-4 w-4" />} loading={email.isPending} disabled={!/\S+@\S+\.\S+/.test(to)} onClick={() => email.mutate()}>Email the PDF</Button>
                </div>
              ) : (
                <p className="text-xs text-muted">Email is not set up yet (Settings → Integrations). Use WhatsApp or download the PDF.</p>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Follow-up tasks: one per document (linked to it) or one for all. */
function TaskDialog({ def, projectId, rows, onDone, onClose }: { def: ResourceDef; projectId: string; rows: Rec[]; onDone: (r: Outcome[]) => void; onClose: () => void }) {
  const [f, setF] = useState({ ownerId: null as string | null, dueDate: todayIso(), priority: 'MEDIUM', note: '', mode: rows.length > 1 ? 'each' : 'each' });
  const run = useMutation({
    mutationFn: async () => {
      const base = { ownerId: f.ownerId, dueDate: f.dueDate, priority: f.priority, status: 'ASSIGNED', category: 'GENERAL' };
      if (f.mode === 'all') {
        const list = rows.map((r) => `• ${def.label} ${titleOf(def, r)}`).join('\n');
        try {
          await api.post(`/projects/${projectId}/r/tasks`, { ...base, title: `Follow up: ${rows.length} ${lowerLabel(def.plural)}`.slice(0, 200), description: `${f.note ? `${f.note}\n\n` : ''}${list}` });
          return [{ title: `${rows.length} ${lowerLabel(def.plural)} in one task`, ok: true }];
        } catch (e) {
          return [{ title: 'Follow-up task', ok: false, reason: (e as Error).message }];
        }
      }
      return eachOf(rows, def, (r) => api.post(`/projects/${projectId}/r/tasks`, { ...base, title: `Follow up: ${def.label} ${titleOf(def, r)}`.slice(0, 200), description: f.note || undefined, relatedType: def.model, relatedId: r.id }));
    },
    onSuccess: onDone,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Follow-up task"
      description="The person gets it in Tasks and on their Today page, with a reminder when it is due."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={run.isPending} disabled={!f.ownerId || !f.dueDate} onClick={() => run.mutate()}>Create</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Assign to" required className="sm:col-span-2">
          <RefSelect source="users" value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} />
        </Field>
        <Field label="Due date" required>
          <Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
        </Field>
        <Field label="Priority">
          <Select options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((p) => ({ value: p, label: humanize(p) }))} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} />
        </Field>
        <Field label="What to do" className="sm:col-span-2">
          <Textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Call the supplier and get a delivery date" aria-label="What to do" />
        </Field>
        {rows.length > 1 && (
          <Field label="Tasks" className="sm:col-span-2">
            <Select options={[{ value: 'each', label: `One task for each document (${rows.length})` }, { value: 'all', label: 'One task for all of them' }]} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

/** Two to four documents field by field; rows that differ are highlighted. */
function CompareDialog({ def, projectId, ids, currency, onClose }: { def: ResourceDef; projectId: string; ids: string[]; currency?: string; onClose: () => void }) {
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: ['p', 'rec', def.key, id], queryFn: () => api.get<Rec>(resourcePath(def, projectId, id)) })) });
  const recs = qs.map((q) => q.data).filter((r): r is Rec => !!r);
  const loading = qs.some((q) => q.isLoading);
  const fields = def.fields.filter((f) => f.type !== 'lines' && !f.hideInForm);
  const lines = def.fields.filter((f) => f.type === 'lines');
  const raw = (f: FieldDef, r: Rec) => JSON.stringify(f.type === 'ref' ? r._labels?.[f.name] ?? r[f.name] : r[f.name] ?? null);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const shown = fields.filter((f) => recs.some((r) => r[f.name] !== null && r[f.name] !== undefined && r[f.name] !== '')).filter((f) => !onlyDiff || new Set(recs.map((r) => raw(f, r))).size > 1);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="xl" title={`Compare ${lowerLabel(def.plural)}`} footer={<Button onClick={onClose}>Close</Button>}>
      {loading ? (
        <LoadingBlock rows={6} />
      ) : (
        <>
          <label className="mb-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Only what differs
          </label>
          <div className="max-h-[60vh] overflow-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface-50 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">Field</th>
                  {recs.map((r) => (
                    <th key={r.id} className="px-3 py-2 text-start font-semibold text-navy-800">{titleOf(def, r)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((f) => {
                  const differs = new Set(recs.map((r) => raw(f, r))).size > 1;
                  return (
                    <tr key={f.name} className={cx('border-t border-line', differs && 'bg-amber-50')}>
                      <td className="px-3 py-1.5 text-xs text-muted">{f.label}</td>
                      {recs.map((r) => (
                        <td key={r.id} className="px-3 py-1.5">{f.name === 'status' ? <StatusBadge status={r.status} /> : renderValue(f, r as Parameters<typeof renderValue>[1], currency)}</td>
                      ))}
                    </tr>
                  );
                })}
                {lines.map((l) => (
                  <tr key={l.name} className="border-t border-line">
                    <td className="px-3 py-1.5 text-xs text-muted">{l.label}</td>
                    {recs.map((r) => (
                      <td key={r.id} className="px-3 py-1.5">{(r[l.name] as unknown[] | undefined)?.length ?? 0}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">Rows that differ are highlighted.</p>
        </>
      )}
    </Dialog>
  );
}

/** Totals of the amount and quantity columns, and how many are in each status. */
function SummaryDialog({ def, rows, currency, onClose }: { def: ResourceDef; rows: Rec[]; currency?: string; onClose: () => void }) {
  const sums = def.fields.filter((f) => f.list && (f.type === 'money' || f.type === 'decimal' || f.type === 'int'));
  const byStatus = new Map<string, number>();
  for (const r of rows) if (r.status) byStatus.set(String(r.status), (byStatus.get(String(r.status)) ?? 0) + 1);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Summary: ${rows.length} selected`} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="space-y-4 text-sm">
        {sums.length > 0 && (
          <table className="w-full">
            <tbody>
              {sums.map((f) => {
                const v = rows.reduce((a, r) => a + (Number(r[f.name]) || 0), 0);
                return (
                  <tr key={f.name} className="border-b border-line">
                    <td className="py-1.5 text-muted">{f.label}</td>
                    <td className="py-1.5 text-end font-semibold tabular-nums">{f.type === 'money' ? formatMoney(String(v), currency) : formatQty(String(v), f.type === 'int' ? 0 : 3)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {byStatus.size > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">By status</p>
            <ul className="flex flex-wrap gap-2">
              {[...byStatus.entries()].map(([s, n]) => (
                <li key={s} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1">
                  <StatusBadge status={s} /> <b>{n}</b>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!sums.length && !byStatus.size && <p className="text-muted">{rows.length} documents selected.</p>}
      </div>
    </Dialog>
  );
}
