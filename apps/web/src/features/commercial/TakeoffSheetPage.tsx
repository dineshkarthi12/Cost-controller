import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ClipboardPaste, Download, Link2, Minus, Plus, Ruler, Save, Search, Trash2 } from 'lucide-react';
import { D, takeoffLineQty, takeoffTotals } from '@toprock/shared';
import { api, ApiError } from '../../lib/api';
import { useAuth, useProjectId } from '../../lib/auth';
import { formatQty as fmt } from '../../lib/format';

const formatQty = (v: string | null | undefined) => fmt(v ?? null, 3);
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Input, KpiCard, LoadingBlock, PermissionDenied, Select, Textarea, cx } from '../../components/ui';
import { PageHeader } from '../../components/layout/AppShell';

interface Item {
  id: string;
  itemCode: string;
  description: string;
  section: string | null;
  unit: string;
  estimatedQty: string;
  contractQty: string;
  takeoffQty: string | null;
  qtyFromTakeoff: boolean;
  isActive: boolean;
  updatedAt: string;
  lineCount: number;
  difference: string | null;
  differencePct: string | null;
}
interface Line {
  id: string;
  number: string;
  date: string;
  location: string | null;
  description: string | null;
  drawingRef: string | null;
  nos: string | null;
  length: string | null;
  width: string | null;
  depth: string | null;
  isDeduction: boolean;
  quantity: string;
  remarks: string | null;
  createdBy: { name: string };
}
interface ListData {
  items: Item[];
  summary: { items: number; measured: number; linked: number; differing: number; lines: number };
  projectStatus: string;
  linkAllowed: boolean;
  canManage: boolean;
}
interface Sheet {
  item: Item;
  lines: Line[];
  totals: { gross: string; deductions: string; net: string };
}
interface Row {
  key: string;
  id: string | null;
  number: string | null;
  date: string | null;
  location: string;
  description: string;
  drawingRef: string;
  nos: string;
  length: string;
  width: string;
  depth: string;
  isDeduction: boolean;
  remarks: string;
}

let seq = 0;
const k = () => `l${++seq}`;
const trimNum = (v: string | null) => (v === null || v === undefined ? '' : String(Number(v)));
const blank = (isDeduction = false): Row => ({ key: k(), id: null, number: null, date: null, location: '', description: '', drawingRef: '', nos: '', length: '', width: '', depth: '', isDeduction, remarks: '' });
const fromLine = (l: Line): Row => ({ key: k(), id: l.id, number: l.number, date: l.date, location: l.location ?? '', description: l.description ?? '', drawingRef: l.drawingRef ?? '', nos: trimNum(l.nos), length: trimNum(l.length), width: trimNum(l.width), depth: trimNum(l.depth), isDeduction: l.isDeduction, remarks: l.remarks ?? '' });
const numeric = (v: string) => v.replace(/[^\d.]/g, '');
const hasDims = (r: Row) => [r.nos, r.length, r.width, r.depth].some((v) => v && Number(v) !== 0);
function rowQty(r: Row): string | null {
  if (!hasDims(r)) return null;
  try {
    return takeoffLineQty({ nos: r.nos || null, length: r.length || null, width: r.width || null, depth: r.depth || null, isDeduction: r.isDeduction }).quantity;
  } catch {
    return null;
  }
}

/** Rows pasted from Excel: Description, Nos, L, B, D (tab separated). "Deduct…" / "Less…" or a negative number marks a deduction. */
function parsePaste(text: string): Row[] {
  const out: Row[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const cells = raw.split('\t').map((c) => c.trim());
    const firstNum = cells.findIndex((c) => /^-?\d+(\.\d+)?$/.test(c.replace(/,/g, '')));
    if (firstNum < 0) continue;
    const description = cells.slice(0, firstNum).filter(Boolean).join(' — ');
    const nums = cells.slice(firstNum, firstNum + 4).map((c) => c.replace(/,/g, ''));
    const negative = nums.some((n) => n.startsWith('-'));
    const [nos = '', length = '', width = '', depth = ''] = nums.map((n) => (/^-?\d+(\.\d+)?$/.test(n) ? n.replace('-', '') : ''));
    out.push({ ...blank(negative || /^(deduct|less|ded\.?)\b/i.test(description)), description, nos, length, width, depth });
  }
  return out;
}

export function TakeoffSheetPage() {
  const projectId = useProjectId();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get('item');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('ALL');
  const list = useQuery({ queryKey: ['p', 'takeoff', projectId], queryFn: () => api.get<ListData>(`/projects/${projectId}/takeoff`), enabled: !!projectId && can('boq.view') });
  const linkAll = useMutation({
    mutationFn: (ids: string[]) => api.post<{ updated: number }>(`/projects/${projectId}/takeoff/link`, { boqItemIds: ids, qtyFromTakeoff: true }),
    onSuccess: (r) => {
      toast.success(`${r.updated} BOQ item(s) now take their quantity from the take-off`);
      void qc.invalidateQueries({ queryKey: ['p', 'takeoff'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const items = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (list.data?.items ?? []).filter((i) => {
      if (s && !`${i.itemCode} ${i.description} ${i.section ?? ''}`.toLowerCase().includes(s)) return false;
      if (show === 'MEASURED') return i.lineCount > 0;
      if (show === 'NOT_MEASURED') return i.lineCount === 0;
      if (show === 'DIFFERS') return i.difference !== null && !D(i.difference).isZero();
      return true;
    });
  }, [list.data, search, show]);

  useEffect(() => {
    // Start on the first item; an item of another project (after switching project) is replaced too.
    if (list.data?.items.length && (!selected || !list.data.items.some((i) => i.id === selected))) setParams({ item: list.data.items[0].id }, { replace: true });
  }, [selected, list.data, setParams]);

  if (!can('boq.view')) return <PermissionDenied />;
  const d = list.data;
  const unlinkedMeasured = (d?.items ?? []).filter((i) => i.lineCount > 0 && !i.qtyFromTakeoff).map((i) => i.id);

  return (
    <div>
      <PageHeader
        title="Measurement sheet"
        subtitle="Quantity take-off per BOQ item: Nos × L × B × D lines with deductions. The total becomes the item’s estimated quantity, and its contract quantity when linked."
        actions={
          <div className="flex flex-wrap gap-2">
            {d?.canManage && d.linkAllowed && unlinkedMeasured.length > 0 && (
              <Button variant="outline" icon={<Link2 className="h-4 w-4" />} loading={linkAll.isPending} onClick={() => linkAll.mutate(unlinkedMeasured)}>Use take-off as BOQ qty ({unlinkedMeasured.length})</Button>
            )}
            <a className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-white px-3.5 text-sm font-medium hover:bg-slate-50" href={api.url(`/projects/${projectId}/takeoff/export.xlsx`)}>
              <Download className="h-4 w-4" />Excel
            </a>
          </div>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="BOQ items measured" value={d ? `${d.summary.measured} / ${d.summary.items}` : '—'} icon={<Ruler className="h-5 w-5" />} sub={d ? `${d.summary.lines} measurement line(s)` : undefined} />
        <KpiCard label="Take-off ≠ BOQ qty" value={d?.summary.differing ?? '—'} tone={d?.summary.differing ? 'warning' : 'success'} sub="Measured items whose total differs" />
        <KpiCard label="Qty follows take-off" value={d?.summary.linked ?? '—'} icon={<Link2 className="h-5 w-5" />} sub={d ? (d.linkAllowed ? 'Contract qty updated automatically' : 'Live project: contract qty changes by variation') : undefined} />
        <KpiCard label="Not measured" value={d ? d.summary.items - d.summary.measured : '—'} tone="neutral" sub="BOQ items without take-off" />
      </div>

      {list.isLoading || !d ? (
        <LoadingBlock rows={8} />
      ) : !d.items.length ? (
        <EmptyState title="No BOQ items yet" description="Add or import the BOQ first; then measure each item here." />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(280px,1fr)_2.4fr] [&>*]:min-w-0">
          <Card bodyClassName="p-0">
            <div className="space-y-2 border-b border-line p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <Input aria-label="Search BOQ items" className="pl-9" placeholder="Search item, description" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <Select aria-label="Show" options={[{ value: 'ALL', label: 'All BOQ items' }, { value: 'MEASURED', label: 'Measured' }, { value: 'NOT_MEASURED', label: 'Not measured' }, { value: 'DIFFERS', label: 'Take-off differs from BOQ' }]} value={show} onChange={(e) => setShow(e.target.value)} />
            </div>
            <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
              {items.map((i) => (
                <li key={i.id}>
                  <button type="button" onClick={() => setParams({ item: i.id })} className={cx('w-full px-3 py-2.5 text-left text-sm hover:bg-slate-50', selected === i.id && 'bg-brand-50 ring-1 ring-inset ring-brand-200')}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium text-brand-700">{i.itemCode}</span>
                      <span className="flex items-center gap-1">
                        {i.qtyFromTakeoff && <Link2 className="h-3.5 w-3.5 text-emerald-600" aria-label="Contract qty follows take-off" />}
                        {i.lineCount ? <Badge tone={i.difference && !D(i.difference).isZero() ? 'warning' : 'success'}>{formatQty(i.takeoffQty)} {i.unit}</Badge> : <Badge>Not measured</Badge>}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{i.description}</span>
                  </button>
                </li>
              ))}
              {!items.length && <li className="p-4 text-sm text-muted">No BOQ items match.</li>}
            </ul>
          </Card>
          {selected && d.items.some((i) => i.id === selected) ? <SheetEditor key={selected} projectId={projectId} boqItemId={selected} canManage={d.canManage} linkAllowed={d.linkAllowed} /> : <Card><EmptyState title="Choose a BOQ item" /></Card>}
        </div>
      )}
    </div>
  );
}

function SheetEditor({ projectId, boqItemId, canManage, linkAllowed }: { projectId: string; boqItemId: string; canManage: boolean; linkAllowed: boolean }) {
  const q = useQuery({ queryKey: ['p', 'takeoff-sheet', projectId, boqItemId], queryFn: () => api.get<Sheet>(`/projects/${projectId}/takeoff/${boqItemId}`) });
  if (q.isLoading || !q.data) return <Card><LoadingBlock rows={6} /></Card>;
  return <SheetForm key={q.data.item.updatedAt} sheet={q.data} projectId={projectId} canManage={canManage} linkAllowed={linkAllowed} />;
}

function SheetForm({ sheet, projectId, canManage, linkAllowed }: { sheet: Sheet; projectId: string; canManage: boolean; linkAllowed: boolean }) {
  const qc = useQueryClient();
  const item = sheet.item;
  const [rows, setRows] = useState<Row[]>(() => (sheet.lines.length ? sheet.lines.map(fromLine) : canManage ? [blank()] : []));
  const [linked, setLinked] = useState(item.qtyFromTakeoff);
  const [pasting, setPasting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const set = (key: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const qtys = rows.map(rowQty);
  const totals = takeoffTotals(rows.flatMap((r, i) => (qtys[i] ? [{ quantity: qtys[i]!, isDeduction: r.isDeduction }] : [])));
  const dirty = JSON.stringify(rows.filter(hasDims).map(({ key: _k, ...r }) => r)) !== JSON.stringify(sheet.lines.map(fromLine).map(({ key: _k, ...r }) => r)) || linked !== item.qtyFromTakeoff;
  const boqQty = linked && linkAllowed ? totals.net : item.contractQty;
  const diff = D(totals.net).minus(D(boqQty));
  const readOnly = !canManage;

  const save = useMutation({
    mutationFn: () =>
      api.put<Sheet>(`/projects/${projectId}/takeoff/${item.id}`, {
        expectedUpdatedAt: item.updatedAt,
        qtyFromTakeoff: linked,
        lines: rows.filter((r) => hasDims(r) || r.location.trim() || r.description.trim()).map((r) => ({ id: r.id, date: r.date, location: r.location.trim() || null, description: r.description.trim() || null, drawingRef: r.drawingRef.trim() || null, nos: r.nos || null, length: r.length || null, width: r.width || null, depth: r.depth || null, isDeduction: r.isDeduction, remarks: r.remarks.trim() || null })),
      }),
    onSuccess: (r) => {
      toast.success(`${r.item.itemCode}: take-off ${formatQty(r.totals.net)} ${r.item.unit} saved${r.item.qtyFromTakeoff && linkAllowed ? ' — BOQ qty updated' : ''}`);
      setErrors({});
      qc.setQueryData(['p', 'takeoff-sheet', projectId, item.id], r);
      void qc.invalidateQueries({ queryKey: ['p', 'takeoff', projectId] });
    },
    onError: (e: Error) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(e.message);
    },
  });

  return (
    <Card
      title={<span>{item.itemCode} · <span className="font-normal">{item.description}</span></span>}
      subtitle={`Unit ${item.unit}${item.section ? ` · ${item.section}` : ''}`}
      actions={!readOnly && <Button size="sm" variant="outline" icon={<ClipboardPaste className="h-4 w-4" />} onClick={() => setPasting(true)}>Paste from Excel</Button>}
    >
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[940px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="w-8 py-2 pr-2">#</th>
              <th className="w-44 py-2 pr-2">Location</th>
              <th className="py-2 pr-2">Description</th>
              <th className="w-24 py-2 pr-2">Drawing</th>
              <th className="w-16 py-2 pr-2 text-right">Nos</th>
              <th className="w-20 py-2 pr-2 text-right">L</th>
              <th className="w-20 py-2 pr-2 text-right">B</th>
              <th className="w-20 py-2 pr-2 text-right">D / H</th>
              <th className="w-24 py-2 pr-2 text-right">Qty</th>
              <th className="w-16 py-2 pr-2 text-center">Deduct</th>
              {!readOnly && <th className="w-8" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const err = errors[`lines.${i}`]?.[0];
              const cell = (field: 'nos' | 'length' | 'width' | 'depth', label: string) => (
                <td className="py-1 pr-2">
                  <Input aria-label={`${label} line ${i + 1}`} inputMode="decimal" className="h-8 px-2 text-right tabular-nums" value={r[field]} disabled={readOnly} onChange={(e) => set(r.key, { [field]: numeric(e.target.value) })} />
                </td>
              );
              return (
                <tr key={r.key} className={cx('border-b border-line/60 align-top', r.isDeduction && 'bg-red-50/60', err && 'bg-amber-50')} title={err}>
                  <td className="py-2 pr-2 text-xs text-muted">{i + 1}</td>
                  <td className="py-1 pr-2"><Input aria-label={`Location line ${i + 1}`} className="h-8 px-2" value={r.location} disabled={readOnly} placeholder={i === 0 ? 'GF, Grid A' : undefined} onChange={(e) => set(r.key, { location: e.target.value })} /></td>
                  <td className="py-1 pr-2"><Input aria-label={`Description line ${i + 1}`} className="h-8 px-2" value={r.description} disabled={readOnly} placeholder={r.isDeduction ? 'Door D1' : ''} onChange={(e) => set(r.key, { description: e.target.value })} /></td>
                  <td className="py-1 pr-2"><Input aria-label={`Drawing line ${i + 1}`} className="h-8 px-2" value={r.drawingRef} disabled={readOnly} onChange={(e) => set(r.key, { drawingRef: e.target.value })} /></td>
                  {cell('nos', 'Nos')}
                  {cell('length', 'Length')}
                  {cell('width', 'Breadth')}
                  {cell('depth', 'Depth')}
                  <td className={cx('py-2 pr-2 text-right font-medium tabular-nums', r.isDeduction && 'text-red-700')}>{qtys[i] ? `${r.isDeduction ? '−' : ''}${formatQty(qtys[i])}` : '—'}</td>
                  <td className="py-2 pr-2 text-center"><input type="checkbox" aria-label={`Deduction line ${i + 1}`} className="h-4 w-4" checked={r.isDeduction} disabled={readOnly} onChange={(e) => set(r.key, { isDeduction: e.target.checked })} /></td>
                  {!readOnly && (
                    <td className="py-1">
                      <Button size="sm" variant="ghost" className="text-red-600" aria-label={`Remove line ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot className="text-sm">
            <tr><td colSpan={8} className="pt-3 pr-2 text-right text-muted">Gross</td><td className="pt-3 pr-2 text-right tabular-nums">{formatQty(totals.gross)}</td><td colSpan={2} /></tr>
            {D(totals.deductions).gt(0) && <tr><td colSpan={8} className="pr-2 text-right text-muted">Less deductions</td><td className="pr-2 text-right tabular-nums text-red-700">−{formatQty(totals.deductions)}</td><td colSpan={2} /></tr>}
            <tr className="font-semibold"><td colSpan={8} className="pr-2 text-right">Net take-off</td><td className={cx('border-t-2 border-double border-ink pr-2 text-right tabular-nums', D(totals.net).lt(0) && 'text-red-700')}>{formatQty(totals.net)}</td><td colSpan={2} className="pl-1 text-xs font-normal text-muted">{item.unit}</td></tr>
          </tfoot>
        </table>
      </div>
      {!rows.length && <p className="py-6 text-center text-sm text-muted">No take-off lines for this item.</p>}

      {!readOnly && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setRows([...rows, { ...blank(), location: rows[rows.length - 1]?.location ?? '' }])}>Add line</Button>
          <Button size="sm" variant="outline" icon={<Minus className="h-4 w-4" />} onClick={() => setRows([...rows, { ...blank(true), location: rows[rows.length - 1]?.location ?? '' }])}>Add deduction</Button>
        </div>
      )}

      <div className="mt-4 grid gap-3 rounded-lg border border-line bg-slate-50 p-3 text-sm sm:grid-cols-4">
        <div><p className="text-xs text-muted">Take-off total</p><p className="font-semibold tabular-nums">{formatQty(totals.net)} {item.unit}</p></div>
        <div><p className="text-xs text-muted">BOQ contract qty{linked && linkAllowed ? ' (after save)' : ''}</p><p className="font-semibold tabular-nums">{formatQty(boqQty)} {item.unit}</p></div>
        <div><p className="text-xs text-muted">Difference</p><p className={cx('font-semibold tabular-nums', !diff.isZero() && 'text-amber-700')}>{diff.gt(0) ? '+' : ''}{formatQty(diff.toString())}{!D(boqQty).isZero() && !diff.isZero() ? ` (${diff.div(D(boqQty)).times(100).toFixed(1)}%)` : ''}</p></div>
        <div><p className="text-xs text-muted">Estimated qty</p><p className="font-semibold tabular-nums">{formatQty(rows.some(hasDims) ? totals.net : item.estimatedQty)}</p></div>
      </div>

      {!readOnly && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {linkAllowed ? (
            <Checkbox label="BOQ contract qty follows this take-off" checked={linked} onChange={(e) => setLinked(e.target.checked)} />
          ) : (
            <p className="text-xs text-muted">Live project: the take-off updates the estimated qty; the contract qty changes through a variation.</p>
          )}
          <Button icon={<Save className="h-4 w-4" />} loading={save.isPending} disabled={!dirty || D(totals.net).lt(0)} onClick={() => save.mutate()}>Save sheet</Button>
        </div>
      )}
      {pasting && (
        <PasteDialog
          onClose={() => setPasting(false)}
          onRows={(add) => {
            setRows([...rows.filter((r) => hasDims(r) || r.description || r.location), ...add]);
            setPasting(false);
          }}
        />
      )}
    </Card>
  );
}

function PasteDialog({ onClose, onRows }: { onClose: () => void; onRows: (rows: Row[]) => void }) {
  const [text, setText] = useState('');
  const parsed = parsePaste(text);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Paste measurement lines from Excel"
      description="Copy the rows in Excel (columns: description, Nos, L, B, D) and paste here. Rows starting with “Deduct” or “Less”, or with a negative number, become deductions."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!parsed.length} onClick={() => onRows(parsed)}>Add {parsed.length} line(s)</Button>
        </>
      }
    >
      <Textarea aria-label="Pasted rows" rows={8} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder={'Wall grid A\t1\t18.5\t0.23\t3\nDeduct door D1\t3\t1\t0.23\t2.1'} />
      {!!parsed.length && (
        <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-xs">
          {parsed.map((r) => (
            <li key={r.key} className={cx(r.isDeduction && 'text-red-700')}>
              {r.isDeduction ? 'Deduct · ' : ''}{r.description || '(no description)'} — {[r.nos, r.length, r.width, r.depth].filter(Boolean).join(' × ')} = {formatQty(rowQty(r))}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
