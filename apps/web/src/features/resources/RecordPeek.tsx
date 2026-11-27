import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ExternalLink, FileText, MoreHorizontal, Pencil, Send, X } from 'lucide-react';
import { humanize, type FieldDef, type ResourceDef } from '@toprock/shared';
import { api } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatDateTime, formatMoney, formatMoneyCompact, formatMoneyShort } from '../../lib/format';
import { Button, LoadingBlock, Menu, StatusBadge, cx } from '../../components/ui';
import { renderValue, resourcePath, type Rec } from './ResourceViews';

interface AuditRow {
  id: string;
  action: string;
  actorName: string;
  createdAt: string;
  summary: string | null;
}
interface AttachmentRow {
  id: string;
  label: string | null;
  file: { id: string; originalName: string; mimeType: string };
}
interface BudgetRow {
  costCodeId: string;
  code: string;
  name: string;
  position: { approvedBudget: string; incurred: string; openCommitments: string; eac: string };
}

const ACTION_LABEL: Record<string, string> = { CREATE: 'Created', UPDATE: 'Updated', SUBMIT: 'Submitted', RESUBMIT: 'Resubmitted', APPROVE: 'Approved', APPROVE_STEP: 'Step approved', REJECT: 'Rejected', RETURN: 'Returned', CANCEL: 'Cancelled', DELETE: 'Deleted', CERTIFY: 'Certified', POST: 'Posted', WITHDRAW: 'Withdrawn' };
const SKIP = new Set(['number', 'status', 'description', 'currency', 'attachments']);

/** The record's headline amount: total, then net payable, then the first listed money field. */
function headlineMoney(def: ResourceDef) {
  const money = def.fields.filter((f) => f.type === 'money');
  return money.find((f) => f.name === 'total') ?? money.find((f) => /net|payable|amount/i.test(f.name) && f.list) ?? money.find((f) => f.list);
}

/**
 * Quick look at a record next to its register: key facts, budget impact of its cost code,
 * attachments and activity, with ↑/↓ to step through the list without leaving it.
 */
export function RecordPeek({
  def,
  id,
  row,
  basePath,
  position,
  onClose,
  onStep,
}: {
  def: ResourceDef;
  id: string;
  row?: Rec;
  basePath: string;
  position: { index: number; total: number };
  onClose: () => void;
  onStep: (delta: 1 | -1) => void;
}) {
  const projectId = useProjectId();
  const { can, project } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const cur = project?.currency ?? 'INR';
  const q = useQuery({ queryKey: ['p', 'rec', def.key, id], queryFn: () => api.get<Rec>(resourcePath(def, projectId, id)), placeholderData: row as Rec | undefined });
  const rec = q.data ?? row;
  const costCodeId = rec && typeof rec.costCodeId === 'string' ? rec.costCodeId : null;
  const budget = useQuery({ queryKey: ['p', 'budget', projectId], queryFn: () => api.get<{ rows: BudgetRow[] }>(`/projects/${projectId}/budget`), enabled: !!costCodeId && can('budget.view'), staleTime: 60_000 });
  const files = useQuery({ queryKey: ['p', 'attachments', def.model, id], queryFn: () => api.get<AttachmentRow[]>(`/projects/${projectId}/attachments`, { entityType: def.model, entityId: id }), enabled: def.projectScoped });
  const audit = useQuery({ queryKey: ['p', 'audit', def.model, id], queryFn: () => api.get<AuditRow[]>('/admin/audit/entity', { entityType: def.model, entityId: id }) });
  const submit = useMutation({
    mutationFn: () => api.post(`${resourcePath(def, projectId, id)}/submit`, {}),
    onSuccess: () => {
      toast.success('Submitted for approval');
      void qc.invalidateQueries({ queryKey: ['p'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ↑/↓ step through the register, Esc closes — unless the user is typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown' && (e.altKey || !t?.closest('tbody'))) (e.preventDefault(), onStep(1));
      else if (e.key === 'ArrowUp' && (e.altKey || !t?.closest('tbody'))) (e.preventDefault(), onStep(-1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onStep]);

  const fullPage = `${basePath}/${id}`;
  const head = headlineMoney(def);
  const perms = rec?._permissions;
  const title = rec ? String(rec.number ?? rec[def.titleField] ?? def.label) : def.label;
  const description = rec && typeof rec.description === 'string' ? rec.description : rec && def.titleField !== 'number' ? String(rec[def.titleField] ?? '') : '';
  const facts: FieldDef[] = def.fields.filter((f) => !SKIP.has(f.name) && f.name !== head?.name && f.name !== def.titleField && f.type !== 'lines' && f.type !== 'textarea' && !f.hideInForm && (f.list || f.required)).slice(0, 8);
  const b = costCodeId ? budget.data?.rows.find((r) => r.costCodeId === costCodeId) : undefined;
  const approved = b ? Number(b.position.approvedBudget) : 0;
  const used = b && approved ? (Number(b.position.incurred) + Number(b.position.openCommitments)) / approved : null;
  const eac = b ? Number(b.position.eac) : 0;
  const over = b ? eac > approved : false;
  const hot = over || (used ?? 0) > 0.9;

  return (
    <section className="card flex max-h-[calc(100dvh-7rem)] min-h-0 flex-col overflow-hidden" aria-label={`${def.label} ${title}`}>
      <header className="flex items-center gap-2 border-b border-[#e9edf3] px-4 py-3">
        <Link to={fullPage} className="truncate text-[15px] font-bold text-brand-600 hover:underline">
          {title}
        </Link>
        {rec && 'status' in rec && <StatusBadge status={String(rec.status)} />}
        <div className="ms-auto flex items-center gap-1 text-xs text-muted">
          <span className="me-1 tabular-nums">
            {position.index + 1} of {position.total}
          </span>
          <button className="grid h-7 w-7 place-items-center rounded-lg border border-line hover:bg-slate-50 disabled:opacity-40" aria-label="Previous record" disabled={position.index <= 0} onClick={() => onStep(-1)}>
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button className="grid h-7 w-7 place-items-center rounded-lg border border-line hover:bg-slate-50 disabled:opacity-40" aria-label="Next record" disabled={position.index >= position.total - 1} onClick={() => onStep(1)}>
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button className="grid h-7 w-7 place-items-center rounded-lg border border-line hover:bg-slate-50" aria-label="Close" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!rec ? (
          <LoadingBlock rows={6} />
        ) : (
          <>
            {head && rec[head.name] != null && (
              <p className="text-[28px] font-bold leading-tight tracking-tight tabular-nums" title={formatMoney(String(rec[head.name]), cur)}>
                {formatMoneyShort(String(rec[head.name]), cur)}
              </p>
            )}
            {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}

            <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-[13px]">
              {facts.map((f) => (
                <div key={f.name} className="contents">
                  <dt className="text-muted">{f.label.replace(/\s*\(.*\)$/, '')}</dt>
                  <dd className="min-w-0 break-words">{renderValue(f, rec, cur)}</dd>
                </div>
              ))}
            </dl>

            {b && used !== null && (
              <div className={cx('mt-4 rounded-xl border px-3 py-2.5', hot ? 'border-red-200 bg-red-50/70' : 'border-emerald-200 bg-emerald-50/60')}>
                <div className={cx('flex justify-between text-xs font-bold', hot ? 'text-red-700' : 'text-emerald-700')}>
                  <span className="flex items-center gap-1">
                    {hot ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    Budget impact · {b.code}
                  </span>
                  <span className="tabular-nums">{(used * 100).toFixed(1)}% consumed</span>
                </div>
                <div className={cx('my-2 h-1.5 overflow-hidden rounded-full', hot ? 'bg-red-100' : 'bg-emerald-100')}>
                  <div className={cx('h-full rounded-full', hot ? 'bg-red-500' : 'bg-emerald-500')} style={{ width: `${Math.min(100, used * 100)}%` }} />
                </div>
                <p className={cx('text-xs', hot ? 'text-red-900/80' : 'text-emerald-900/80')}>
                  Forecast {formatMoneyCompact(String(eac), cur)} vs budget {formatMoneyCompact(String(approved), cur)}
                  {over ? (
                    <>
                      {' '}— <b>over by {formatMoneyCompact(String(eac - approved), cur)}</b>
                    </>
                  ) : (
                    ` — ${formatMoneyCompact(String(approved - eac), cur)} to spare`
                  )}
                </p>
              </div>
            )}

            {!!files.data?.length && (
              <>
                <h3 className="mb-2 mt-5 text-[11px] font-bold uppercase tracking-wider text-muted">Attachments</h3>
                <ul className="grid grid-cols-2 gap-2">
                  {files.data.slice(0, 4).map((a) => (
                    <li key={a.id}>
                      <a href={api.url(`/files/${a.file.id}`)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-xs hover:bg-slate-50">
                        <FileText className="h-4 w-4 shrink-0 text-brand-600" />
                        <span className="truncate">{a.label ?? a.file.originalName}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {!!audit.data?.length && (
              <>
                <h3 className="mb-2 mt-5 text-[11px] font-bold uppercase tracking-wider text-muted">Activity</h3>
                <ol className="relative space-y-3 ps-5 before:absolute before:bottom-1 before:start-[5px] before:top-1 before:w-0.5 before:bg-[#e9edf3]">
                  {audit.data.slice(0, 6).map((a) => (
                    <li key={a.id} className="relative text-[13px]">
                      <span className={cx('absolute -start-5 top-1 h-3 w-3 rounded-full border-2', /APPROV|CERTIF|POST/.test(a.action) ? 'border-emerald-500 bg-emerald-500' : 'border-slate-400 bg-white')} aria-hidden />
                      <span className="block">
                        {ACTION_LABEL[a.action] ?? humanize(a.action)} by {a.actorName}
                      </span>
                      <span className="text-xs text-muted">{formatDateTime(a.createdAt)}</span>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </>
        )}
      </div>

      <footer className="flex gap-2 border-t border-[#e9edf3] px-4 py-3">
        {perms?.canSubmit && def.model !== 'measurement' ? (
          <Button className="flex-1" icon={<Send className="h-4 w-4" />} loading={submit.isPending} onClick={() => submit.mutate()}>
            Submit for approval
          </Button>
        ) : perms?.canEdit ? (
          <Button className="flex-1" icon={<Pencil className="h-4 w-4" />} onClick={() => navigate(`${fullPage}/edit`)}>
            Edit
          </Button>
        ) : null}
        <Button variant="outline" className="flex-1" icon={<ExternalLink className="h-4 w-4" />} onClick={() => navigate(fullPage)}>
          Open full page
        </Button>
        <Menu
          trigger={
            <Button variant="outline" aria-label="More actions" className="px-3">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          }
          items={[
            ...(perms?.canEdit ? [{ label: 'Edit', icon: <Pencil className="h-4 w-4" />, onSelect: () => navigate(`${fullPage}/edit`) }] : []),
            { label: 'Open full page', icon: <ExternalLink className="h-4 w-4" />, onSelect: () => navigate(fullPage) },
            { label: 'Copy link', icon: <FileText className="h-4 w-4" />, onSelect: () => void navigator.clipboard?.writeText(window.location.origin + fullPage).then(() => toast.success('Link copied')) },
          ]}
        />
      </footer>
    </section>
  );
}
