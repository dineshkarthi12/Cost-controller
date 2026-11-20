import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, FileUp, Upload } from 'lucide-react';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { Badge, Button, Checkbox, Dialog, cx } from '../../components/ui';

type Status = 'CHANGE' | 'SAME' | 'ADD' | 'NOT_FOUND' | 'INVALID' | 'DUPLICATE';
interface Row {
  row: number;
  code: string;
  name: string | null;
  unit: string | null;
  currentRate: string | null;
  listRate: string | null;
  newRate: string | null;
  status: Status;
  note?: string;
}
interface Preview {
  rateColumn: string;
  rows: Row[];
  summary: { change: number; same: number; add: number; notFound: number; invalid: number; duplicate: number; blank: number };
}

const TONE: Record<Status, 'success' | 'info' | 'neutral' | 'warning' | 'danger'> = { CHANGE: 'info', ADD: 'success', SAME: 'neutral', NOT_FOUND: 'warning', INVALID: 'danger', DUPLICATE: 'warning' };
const LABEL: Record<Status, string> = { CHANGE: 'Rate changes', ADD: 'Add to list', SAME: 'No change', NOT_FOUND: 'Not found', INVALID: 'Not a rate', DUPLICATE: 'Repeated' };

/** A change of more than this share is flagged, as it is often a typing mistake (an extra zero, a rate per bag typed per tonne). */
const BIG_CHANGE = 0.3;
/** Change against the current rate, or against the preset list rate when there is none yet. */
const changeOf = (r: Row) => {
  const base = r.currentRate ?? r.listRate;
  return base && r.newRate && Number(base) > 0 ? (Number(r.newRate) - Number(base)) / Number(base) : null;
};
const checked = (r: Row) => r.status === 'CHANGE' || r.status === 'ADD';

/** Rates tab: upload the corrected rate list (or any sheet with Code and a rate column), check the changes, apply them in one go. */
export function RateUploadButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => setOpen(true)}>
        Upload rates (Excel)
      </Button>
      {open && <RateUploadDialog open={open} onOpenChange={setOpen} />}
    </>
  );
}

function RateUploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [addMissing, setAddMissing] = useState(true);
  const [show, setShow] = useState<'todo' | 'all' | 'problems'>('todo');

  const read = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append('file', file!);
      return api.upload<Preview>('/material-rates/upload', form);
    },
    onSuccess: setPreview,
    onError: (e: Error) => toast.error(e.message),
  });
  const applicable = (preview?.rows ?? []).filter((r) => r.status === 'CHANGE' || (addMissing && r.status === 'ADD'));
  const apply = useMutation({
    mutationFn: () => api.post<{ changed: number; added: number; repriced: { lines: number; projects: number } }>('/material-rates/upload/apply', { items: applicable.map((r) => ({ code: r.code, rate: r.newRate })), addMissing }),
    onSuccess: (r) => {
      toast.success(`${r.changed} rate${r.changed === 1 ? '' : 's'} changed${r.added ? `, ${r.added} material${r.added === 1 ? '' : 's'} added` : ''}${r.repriced.lines ? `. ${r.repriced.lines} BOM line${r.repriced.lines === 1 ? '' : 's'} re-priced` : ''}`);
      void qc.invalidateQueries({ queryKey: ['p'] });
      void qc.invalidateQueries({ queryKey: ['material-presets'] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = (preview?.rows ?? []).filter((r) => (show === 'all' ? true : show === 'problems' ? ['NOT_FOUND', 'INVALID', 'DUPLICATE'].includes(r.status) : r.status === 'CHANGE' || r.status === 'ADD'));
  const big = (preview?.rows ?? []).filter((r) => checked(r) && Math.abs(changeOf(r) ?? 0) > BIG_CHANGE).length;
  const s = preview?.summary;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="Upload corrected rates"
      description="Download the rate list, fill the “Checked rate” column (or use any sheet with a Code column and a Rate column), then upload it here. Nothing changes until you press Apply; rows left blank are not touched."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {preview ? (
            <Button disabled={!applicable.length} loading={apply.isPending} onClick={() => apply.mutate()}>
              Apply {applicable.length} rate{applicable.length === 1 ? '' : 's'}
            </Button>
          ) : (
            <Button disabled={!file} loading={read.isPending} icon={<FileUp className="h-4 w-4" />} onClick={() => read.mutate()}>
              Read file
            </Button>
          )}
        </>
      }
    >
      {!preview ? (
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line px-4 py-10 text-center hover:bg-slate-50">
          <FileUp className="h-8 w-8 text-muted" aria-hidden />
          <span className="text-sm font-medium text-ink">{file ? file.name : 'Choose an Excel (.xlsx) or CSV file'}</span>
          <span className="text-xs text-muted">Columns used: Code, and Checked rate / New rate / Standard rate / Rate</span>
          <input
            type="file"
            className="sr-only"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            aria-label="Rate file"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
            }}
          />
        </label>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Rates read from the column <b className="text-ink">“{preview.rateColumn}”</b> of {file?.name}.
          </p>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone="info">{s!.change} to change</Badge>
            {s!.add > 0 && <Badge tone="success">{s!.add} not in your list</Badge>}
            <Badge tone="neutral">{s!.same} already the same</Badge>
            <Badge tone="neutral">{s!.blank} blank (skipped)</Badge>
            {s!.notFound + s!.invalid + s!.duplicate > 0 && <Badge tone="warning">{s!.notFound + s!.invalid + s!.duplicate} with a problem</Badge>}
          </div>
          {s!.add > 0 && <Checkbox label={`Also add the ${s!.add} material${s!.add === 1 ? '' : 's'} from the preset list that are not in your list yet, with these rates`} checked={addMissing} onChange={(e) => setAddMissing(e.target.checked)} />}
          {big > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {big} rate{big === 1 ? ' differs' : 's differ'} by more than {BIG_CHANGE * 100}% from the current rate (or the preset list rate), marked below. Check for typing mistakes such as a missing zero or a rate for another unit.
            </p>
          )}
          <div className="flex gap-1 text-sm" role="tablist">
            {(
              [
                ['todo', `To apply (${s!.change + s!.add})`],
                ['problems', `Problems (${s!.notFound + s!.invalid + s!.duplicate})`],
                ['all', `All rows (${preview.rows.length})`],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={show === k} className={cx('rounded-md px-3 py-1', show === k ? 'bg-navy-800 text-white' : 'text-muted hover:bg-slate-100')} onClick={() => setShow(k)}>
                {label}
              </button>
            ))}
          </div>
          <div className="max-h-[50vh] overflow-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs text-muted uppercase">
                <tr>
                  <th className="px-3 py-2 font-semibold">Material</th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Now</th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">New</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => {
                  const ch = changeOf(r);
                  const flag = checked(r) && Math.abs(ch ?? 0) > BIG_CHANGE;
                  return (
                    <tr key={`${r.row}:${r.code}`} className={cx('align-top', flag && 'bg-amber-50')}>
                      <td className="px-3 py-2">
                        <span className="block text-ink">{r.name ?? r.code}</span>
                        <span className="block text-xs text-muted">
                          Row {r.row} · {r.code}
                          {r.unit ? ` · per ${r.unit}` : ''}
                        </span>
                        {r.note && <span className="block text-xs text-amber-800">{r.note}</span>}
                        <span className="mt-1 block sm:hidden">
                          <Badge tone={TONE[r.status]}>{LABEL[r.status]}</Badge>
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-muted">
                        {r.currentRate !== null ? formatMoney(r.currentRate) : '—'}
                        {r.currentRate === null && r.listRate !== null && <span className="block text-[11px]">list {formatMoney(r.listRate)}</span>}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {r.newRate !== null ? formatMoney(r.newRate) : '—'}
                        {ch !== null && checked(r) && <span className={cx('block text-[11px]', flag ? 'font-semibold text-amber-800' : 'text-muted')}>{`${ch > 0 ? '+' : ''}${(ch * 100).toFixed(1)}%`}</span>}
                      </td>
                      <td className="hidden px-3 py-2 sm:table-cell">
                        <Badge tone={TONE[r.status]}>{LABEL[r.status]}</Badge>
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-sm text-muted">
                      Nothing here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <button type="button" className="text-xs font-medium text-brand-600 hover:underline" onClick={() => setPreview(null)}>
            Choose another file
          </button>
        </div>
      )}
    </Dialog>
  );
}
