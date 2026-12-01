import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm, useFieldArray, Controller, type UseFormReturn } from 'react-hook-form';
import { useBlocker } from 'react-router';
import Decimal from 'decimal.js';
import { AlertCircle, FileSpreadsheet, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { buildObjectSchema, humanize, lowerLabel, type FieldDef, type ResourceDef } from '@toprock/shared';
import { api, ApiError } from '../../lib/api';
import { useProjectId } from '../../lib/auth';
import { useFormDraft, clearDraft } from '../../lib/drafts';
import { formatMoney } from '../../lib/format';
import { Button, Checkbox, Field, Input, Select, Textarea, cx, ConfirmDialog } from '../ui';
import { tr } from '../../lib/i18n';
import { RefSelect, type RefOption } from './RefSelect';
import { SuggestInput, matchSuggestions, type Suggestion } from './SuggestInput';

type Values = Record<string, unknown>;

const pctToUi = (v: unknown) => (v === null || v === undefined || v === '' ? '' : new Decimal(String(v)).times(100).toDecimalPlaces(4).toString());
const pctToApi = (v: unknown) => (v === null || v === undefined || v === '' ? v : new Decimal(String(v)).div(100).toDecimalPlaces(6).toString());

function toUiValue(f: FieldDef, v: unknown): unknown {
  if (f.type === 'percent') return pctToUi(v);
  if ((f.type === 'date' || f.type === 'datetime') && typeof v === 'string') return v.slice(0, 10);
  if (f.type === 'lines' && Array.isArray(v)) return v.map((row) => toUiRow(f.lines ?? [], row));
  if (f.type === 'tags') return Array.isArray(v) ? v : [];
  if (f.type === 'boolean') return !!v;
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? String(v) : v;
}

function toUiRow(fields: FieldDef[], row: Record<string, unknown>) {
  const out: Record<string, unknown> = { _labels: row._labels };
  for (const f of fields) out[f.name] = toUiValue(f, row[f.name] ?? (f.default as unknown) ?? (f.type === 'boolean' ? false : ''));
  return out;
}

function toApiValue(f: FieldDef, v: unknown): unknown {
  if (f.type === 'percent') return pctToApi(v);
  if (f.type === 'int') return v === '' || v === null || v === undefined ? (f.required ? v : null) : Number(v);
  if (f.type === 'lines' && Array.isArray(v))
    return v.map((row: Record<string, unknown>) => {
      const o: Record<string, unknown> = {};
      for (const lf of f.lines ?? []) if (!lf.readOnly && lf.name in row) o[lf.name] = toApiValue(lf, row[lf.name]);
      return o;
    });
  return v;
}

export function defaultValues(def: ResourceDef, record?: Record<string, unknown> | null, overrides: Values = {}): Values {
  const out: Values = {};
  for (const f of def.fields) {
    if (f.readOnly && !record) continue;
    const raw = record ? record[f.name] : (overrides[f.name] ?? f.default ?? (f.type === 'lines' ? [{}] : f.type === 'boolean' ? false : f.type === 'tags' ? [] : ''));
    out[f.name] = f.type === 'lines' && !record && Array.isArray(raw) ? raw.map((r) => toUiRow(f.lines ?? [], r as Record<string, unknown>)) : toUiValue(f, raw);
  }
  return { ...out, ...(record ? {} : Object.fromEntries(Object.entries(overrides).filter(([k]) => !def.fields.some((f) => f.name === k && f.type === 'lines')))) };
}

const AUTOFILL_ALIASES: Record<string, string[]> = { standardRate: ['estimatedRate', 'rate'], unitRate: ['rate'], unit: ['unit'], description: ['description'], costCodeId: ['costCodeId'], taxRate: ['taxRate'] };

export function FieldInput({ f, value, onChange, error, label, refParams, onRefPicked, disabled, suggestionItems, id: idProp }: { f: FieldDef; value: unknown; onChange: (v: unknown) => void; error?: string; label?: string | null; refParams?: Record<string, string | undefined>; onRefPicked?: (o?: RefOption) => void; disabled?: boolean; suggestionItems?: Suggestion[]; /** Unique id when the same field repeats (lines). */ id?: string }) {
  const id = idProp ?? `f-${f.name}`;
  const common = { id, disabled, invalid: !!error };
  switch (f.type) {
    case 'textarea':
      return <Textarea {...common} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} maxLength={f.maxLength ?? 10000} />;
    case 'int':
      return <Input {...common} type="number" inputMode="numeric" step={1} min={f.min} max={f.max} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'decimal':
    case 'money':
      return <Input {...common} inputMode="decimal" className="num" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value.replace(/[^\d.-]/g, ''))} placeholder={f.type === 'money' ? '0.00' : '0'} />;
    case 'percent':
      return (
        <div className="relative">
          <Input {...common} inputMode="decimal" className="num pe-7" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} />
          <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
        </div>
      );
    case 'date':
    case 'datetime':
      return <Input {...common} type="date" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'select':
      // A required list with nothing chosen yet shows "Select…" rather than looking as if its first option were chosen.
      return <Select {...common} options={f.options ?? []} placeholder={f.required ? (value ? undefined : 'Select…') : '—'} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'boolean':
      return <Checkbox id={id} disabled={disabled} label={f.label} checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
    case 'ref':
      return <RefSelect id={id} source={f.ref!} value={(value as string) || null} initialLabel={label ?? undefined} onChange={(v, o) => { onChange(v ?? ''); onRefPicked?.(o); }} disabled={disabled} invalid={!!error} params={refParams} label={f.label} />;
    case 'tags': {
      const arr = (value as string[]) ?? [];
      if (f.options)
        return (
          <div className="flex flex-wrap gap-3 pt-1">
            {f.options.map((o) => (
              <Checkbox key={o} label={humanize(o)} checked={arr.includes(o)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...arr, o] : arr.filter((x) => x !== o))} />
            ))}
          </div>
        );
      return <TagsInput id={id} value={arr} onChange={onChange} disabled={disabled} suggestions={f.suggestions} />;
    }
    default:
      if (suggestionItems?.length || f.suggestions?.length)
        return <SuggestInput id={id} disabled={disabled} invalid={!!error} items={suggestionItems ?? f.suggestions!.map((v) => ({ value: v }))} value={(value as string) ?? ''} onChange={onChange} placeholder={f.placeholder ?? 'Type to search, or type your own'} maxLength={f.maxLength ?? 300} />;
      return <Input {...common} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} maxLength={f.maxLength ?? 300} />;
  }
}

function TagsInput({ id, value, onChange, disabled, suggestions }: { id?: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; suggestions?: readonly string[] }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const items = useMemo(() => (suggestions ?? []).filter((x) => !value.includes(x)).map((v) => ({ value: v })), [suggestions, value]);
  // Short lists open on focus; otherwise suggestions appear once you type.
  const shown = text.trim() ? matchSuggestions(items, text, 8) : items.length && items.length <= 60 ? items : [];
  const isOpen = open && shown.length > 0 && !disabled;
  const add = (raw = text) => {
    const t = raw.trim();
    // Typed text that matches a suggestion apart from letter case uses the suggestion's spelling.
    const canonical = suggestions?.find((x) => x.toLowerCase() === t.toLowerCase()) ?? t;
    if (canonical && !value.includes(canonical)) onChange([...value, canonical]);
    setText('');
    setActive(0);
  };
  return (
    <div className="relative">
      <div className="input flex flex-wrap items-center gap-1.5 py-1.5">
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded bg-brand-50 px-2 py-0.5 text-xs text-navy-800">
            {t}
            {!disabled && (
              <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
                ×
              </button>
            )}
          </span>
        ))}
        <input
          id={id}
          className="min-w-[120px] flex-1 border-0 p-0 text-sm focus:outline-none focus:ring-0"
          value={text}
          disabled={disabled}
          role={suggestions ? 'combobox' : undefined}
          aria-expanded={suggestions ? isOpen : undefined}
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && isOpen) {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, shown.length - 1));
            } else if (e.key === 'ArrowUp' && isOpen) {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Escape') setOpen(false);
            else if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(isOpen && text.trim() ? shown[Math.min(active, shown.length - 1)].value : text);
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => {
            setOpen(false);
            add();
          }}
          placeholder={value.length ? '' : suggestions ? 'Type to search, or type your own' : 'Type and press Enter'}
        />
      </div>
      {isOpen && (
        <ul role="listbox" className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {shown.map((s, i) => (
            <li
              key={s.value}
              role="option"
              aria-selected={i === active}
              className={cx('cursor-pointer px-3 py-1.5 text-sm text-ink', i === active ? 'bg-brand-50' : 'hover:bg-slate-50')}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => add(s.value)}
            >
              {s.value}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function linePreview(row: Record<string, unknown>): string | null {
  const q = row.qty ?? row.actualCount;
  const r = row.rate ?? row.estimatedRate ?? row.hourlyRate;
  try {
    if (q && r && /^-?\d/.test(String(q)) && /^\d/.test(String(r))) {
      let v = new Decimal(String(q)).times(String(r));
      if (row.hourlyRate && row.regularHours) v = new Decimal(String(row.actualCount ?? 0)).times(new Decimal(String(row.regularHours)).times(String(row.hourlyRate)).plus(new Decimal(String(row.overtimeHours || 0)).times(String(row.overtimeRate || 0))));
      if (row.discountPct) v = v.times(new Decimal(1).minus(new Decimal(String(row.discountPct)).div(100)));
      return formatMoney(v.toFixed(2));
    }
  } catch {
    return null;
  }
  return null;
}

interface ReadLines {
  sheet: string;
  headerRow: number;
  columns: Record<string, string>;
  lines: Array<{ row: number; values: Record<string, unknown>; _labels: Record<string, string>; problems: string[] }>;
  skipped: Array<{ row: number; reason: string }>;
  rowsInFile: number;
}

/** "Fill from Excel": every row of the sheet becomes a line, in the file's order; nothing is saved until the form is. */
function ExcelLines({ resourceKey, f, onLines }: { resourceKey: string; f: FieldDef; onLines: (rows: Record<string, unknown>[], result: ReadLines) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const projectId = useProjectId();
  const [busy, setBusy] = useState(false);
  const read = async (file: File) => {
    const form = new FormData();
    form.append('resource', resourceKey);
    form.append('field', f.name);
    if (projectId) form.append('projectId', projectId);
    form.append('file', file);
    setBusy(true);
    try {
      const r = await api.upload<ReadLines>('/imports/lines', form);
      onLines(r.lines.map((l) => ({ ...toUiRow(f.lines ?? [], l.values), _labels: l._labels, _row: l.row, _problems: l.problems })), r);
      const issues = r.lines.filter((l) => l.problems.length).length;
      toast.success(`${r.lines.length} line(s) read from “${r.sheet}”, in the file's order${r.skipped.length ? `; ${r.skipped.length} total/blank row(s) left out` : ''}${issues ? `. ${issues} line(s) need checking (marked in amber).` : '.'}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input ref={input} type="file" hidden accept=".xlsx,.csv" aria-label={`${f.label} Excel file`} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file); }} />
      <Button type="button" variant="outline" size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} loading={busy} onClick={() => input.current?.click()}>
        Fill from Excel
      </Button>
    </>
  );
}

function LinesEditor({ f, form, errors, disabled, refParams, resourceKey }: { f: FieldDef; form: UseFormReturn<Values>; errors: Record<string, string>; disabled?: boolean; refParams?: (lineField: string, row: Record<string, unknown>) => Record<string, string | undefined> | undefined; resourceKey?: string }) {
  const { fields, append, remove, replace } = useFieldArray({ control: form.control, name: f.name as never });
  const [excel, setExcel] = useState<ReadLines | null>(null);
  const lineFields = (f.lines ?? []).filter((x) => !x.hideInForm);
  const editable = lineFields.filter((x) => !x.readOnly);
  const readOnly = lineFields.filter((x) => x.readOnly);
  const rows = form.watch(f.name) as Record<string, unknown>[] | undefined;
  return (
    <div className="space-y-3">
      {fields.map((item, idx) => {
        const row = rows?.[idx] ?? {};
        const labels = (row._labels as Record<string, string> | undefined) ?? {};
        const preview = linePreview(row);
        const problems = (row._problems as string[] | undefined) ?? [];
        return (
          <div key={item.id} className={cx('rounded-lg border p-3', problems.length ? 'border-amber-300 bg-amber-50/60' : 'border-line bg-slate-50/60')}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">
                {tr(`${f.label.replace(/ lines$/i, '')} line ${idx + 1}`)}
                {row._row !== undefined && <span className="ms-1 font-normal">(Excel row {String(row._row)})</span>}
                {preview && <span className="ms-2 font-normal text-ink">≈ {preview}</span>}
                {problems.length > 0 && <span className="ms-2 font-normal text-amber-800">{problems.join(' · ')}</span>}
              </span>
              {!disabled && fields.length > (f.required ? 1 : 0) && (
                <button type="button" onClick={() => remove(idx)} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50" aria-label={`Remove line ${idx + 1}`}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
              {editable.map((lf) => {
                const name = `${f.name}.${idx}.${lf.name}`;
                const err = errors[name];
                return (
                  <Controller
                    key={lf.name}
                    control={form.control}
                    name={name}
                    render={({ field }) =>
                      lf.type === 'boolean' ? (
                        <div className="flex items-end pb-2">
                          <FieldInput id={`f-${f.name}-${idx}-${lf.name}`} f={lf} value={field.value} onChange={field.onChange} disabled={disabled} />
                        </div>
                      ) : (
                        <Field label={lf.label} htmlFor={`f-${f.name}-${idx}-${lf.name}`} required={lf.required} error={err} className={cx(lf.type === 'textarea' && 'sm:col-span-2')}>
                          <FieldInput
                            id={`f-${f.name}-${idx}-${lf.name}`}
                            f={lf}
                            value={field.value}
                            onChange={field.onChange}
                            error={err}
                            label={labels[lf.name]}
                            disabled={disabled}
                            refParams={refParams?.(lf.name, row)}
                            onRefPicked={(o) => {
                              form.setValue(`${f.name}.${idx}._labels.${lf.name}` as never, (o?.label ?? null) as never);
                              for (const [k, v] of Object.entries(o?.extra ?? {})) {
                                for (const target of AUTOFILL_ALIASES[k] ?? []) {
                                  if (target === lf.name || !lineFields.some((x) => x.name === target && !x.readOnly) || v === null) continue;
                                  const cur = form.getValues(`${f.name}.${idx}.${target}` as never) as unknown;
                                  if (cur === '' || cur === undefined || cur === null) form.setValue(`${f.name}.${idx}.${target}` as never, (target === 'taxRate' ? pctToUi(v) : v) as never, { shouldDirty: true });
                                }
                              }
                            }}
                          />
                        </Field>
                      )
                    }
                  />
                );
              })}
              {readOnly.some((r) => row[r.name] !== undefined && row[r.name] !== '') &&
                readOnly.map((r) => (
                  <div key={r.name}>
                    <p className="label">{r.label}</p>
                    <p className="py-2 text-sm tabular-nums text-ink">{r.type === 'money' ? formatMoney(String(row[r.name] ?? '0')) : String(row[r.name] ?? '—')}</p>
                  </div>
                ))}
            </div>
          </div>
        );
      })}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => append(toUiRow(f.lines ?? [], {}) as never)}>
            {`Add ${lowerLabel(f.label.replace(/ lines$/i, ''))} line`}
          </Button>
          {resourceKey && (
            <ExcelLines
              resourceKey={resourceKey}
              f={f}
              onLines={(newRows, r) => {
                // Replace the empty starting line; otherwise add after the lines already entered.
                const current = (form.getValues(f.name) as Record<string, unknown>[] | undefined) ?? [];
                const blank = current.every((x) => (f.lines ?? []).every((lf) => lf.readOnly || x[lf.name] === '' || x[lf.name] === undefined || x[lf.name] === null || x[lf.name] === lf.default || (lf.type === 'percent' && x[lf.name] === pctToUi(lf.default))));
                replace((blank ? newRows : [...current, ...newRows]) as never);
                setExcel(r);
              }}
            />
          )}
        </div>
      )}
      {excel && (
        <p className="rounded-lg border border-line bg-white p-2 text-xs text-muted">
          From “{excel.sheet}” (headers on row {excel.headerRow}): {excel.lines.length} line(s) read, rows {excel.lines[0]?.row}–{excel.lines[excel.lines.length - 1]?.row}. Columns used: {Object.entries(excel.columns).map(([k, h]) => `${(f.lines ?? []).find((x) => x.name === k)?.label ?? k} ← “${h}”`).join(', ')}.
          {excel.skipped.length > 0 && <> Left out: {excel.skipped.map((x) => `row ${x.row} (${x.reason})`).join(', ')}.</>}
        </p>
      )}
      {errors[f.name] && <p className="text-xs text-red-600">{errors[f.name]}</p>}
    </div>
  );
}

export interface ResourceFormProps {
  def: ResourceDef;
  mode: 'create' | 'update';
  record?: Record<string, unknown> | null;
  initial?: Values;
  draftKey?: string | null;
  onSubmit: (body: Values) => Promise<unknown>;
  onCancel?: () => void;
  submitLabel?: string;
  hideFields?: string[];
  lockedFields?: string[];
  refParams?: (field: string, row: Record<string, unknown>, values: Values) => Record<string, string | undefined> | undefined;
  extra?: ReactNode;
}

/** Metadata-driven form: the same field definitions validate on the server. */
export function ResourceForm({ def, mode, record, initial, draftKey, onSubmit, onCancel, submitLabel, hideFields = [], lockedFields = [], refParams, extra }: ResourceFormProps) {
  const form = useForm<Values>({ defaultValues: defaultValues(def, record, initial) });
  const { restored, discard } = useFormDraft(mode === 'create' ? (draftKey ?? null) : null, form);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<{ message: string; list?: string[]; needsReason?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dupReason, setDupReason] = useState<{ open: boolean; body?: Values }>({ open: false });
  const schema = useMemo(() => buildObjectSchema(def.fields, mode), [def, mode]);
  const values = form.watch();

  /** Ready-made items offered while typing in the autofill field, each with a short hint (e.g. code · unit · category). */
  const autofillItems = useMemo<Suggestion[] | undefined>(() => {
    const af = def.autofill;
    if (!af) return undefined;
    return af.items.map((it) => {
      const r = it as Record<string, unknown>;
      const hint = ['code', 'unit', 'category', 'supplies'].map((k) => (Array.isArray(r[k]) ? (r[k] as string[]).join(', ') : r[k])).filter((v) => typeof v === 'string' && v).join(' · ');
      return { value: String(r[af.from] ?? ''), hint: hint || undefined };
    });
  }, [def]);

  /** Fills the still-empty fields from a ready-made item whose `from` value matches (see ResourceDef.autofill). */
  const applyAutofill = (name: string, value: unknown) => {
    const af = def.autofill;
    if (!af || af.from !== name || typeof value !== 'string' || !value.trim()) return;
    const key = value.trim().toLowerCase();
    const item = af.items.find((it) => String((it as Record<string, unknown>)[af.from] ?? '').toLowerCase() === key) as Record<string, unknown> | undefined;
    if (!item) return;
    for (const [k, v] of Object.entries(item)) {
      if (k === af.from || v === undefined || v === null) continue;
      const f = def.fields.find((x) => x.name === k && !x.readOnly);
      if (!f || lockedFields.includes(k)) continue;
      const cur = form.getValues(k);
      if (cur === '' || cur === undefined || cur === null || (Array.isArray(cur) && cur.length === 0)) form.setValue(k, toUiValue(f, Array.isArray(v) ? [...v] : v), { shouldDirty: true });
    }
  };

  // onSubmit usually navigates to the saved record before `saved` state updates, so the blocker reads a ref.
  const submittingRef = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => form.formState.isDirty && !saved && !submittingRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (form.formState.isDirty && !saved) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [form.formState.isDirty, saved]);

  const visible = def.fields.filter((f) => !f.readOnly && !f.hideInForm && !hideFields.includes(f.name) && !(mode === 'update' && f.createOnly && !lockedFields.includes(f.name)));
  const sections = visible.reduce<Record<string, FieldDef[]>>((acc, f) => {
    const s = f.type === 'lines' ? `__lines_${f.name}` : (f.section ?? 'Details');
    (acc[s] ??= []).push(f);
    return acc;
  }, {});

  const submit = async (extraBody: Values = {}) => {
    setErrors({});
    setFormError(null);
    const raw = form.getValues();
    const body: Values = {};
    for (const f of def.fields) {
      if (f.readOnly || !(f.name in raw)) continue;
      if (mode === 'update' && f.createOnly) continue;
      body[f.name] = toApiValue(f, raw[f.name]);
    }
    Object.assign(body, extraBody);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) errs[issue.path.join('.')] = issue.message;
      setErrors(errs);
      setFormError({ message: 'Please correct the highlighted fields.' });
      return;
    }
    setSaving(true);
    submittingRef.current = true;
    try {
      await onSubmit({ ...body, ...(record?.updatedAt ? { expectedUpdatedAt: record.updatedAt } : {}) });
      setSaved(true);
      if (draftKey) clearDraft(draftKey);
    } catch (e) {
      submittingRef.current = false;
      if (e instanceof ApiError) {
        const fe = e.fieldErrors;
        setErrors(Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]])));
        const details = e.details as { errors?: string[]; needsReason?: boolean } | undefined;
        if (details?.needsReason) {
          setDupReason({ open: true, body: extraBody });
          setFormError({ message: e.message, needsReason: true });
        } else setFormError({ message: e.message, list: details?.errors });
      } else setFormError({ message: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
      className="space-y-6"
    >
      {restored && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">
          <span>Restored an unsaved draft from this device.</span>
          <button
            type="button"
            className="inline-flex items-center gap-1 font-medium hover:underline"
            onClick={() => {
              discard();
              form.reset(defaultValues(def, record, initial));
            }}
          >
            <RotateCcw className="h-4 w-4" /> Start over
          </button>
        </div>
      )}
      {def.description && mode === 'create' && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-muted">{def.description}</p>}
      {Object.entries(sections).map(([section, fs]) =>
        section.startsWith('__lines_') ? (
          <fieldset key={section}>
            <legend className="mb-3 text-sm font-semibold text-ink">{tr(fs[0].label)}</legend>
            <LinesEditor f={fs[0]} form={form} errors={errors} resourceKey={def.key} refParams={refParams ? (lf, row) => refParams(lf, row, values) : undefined} />
          </fieldset>
        ) : (
          <fieldset key={section}>
            {Object.keys(sections).length > 1 && <legend className="mb-3 text-sm font-semibold text-ink">{tr(section)}</legend>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {fs.map((f) => (
                <Controller
                  key={f.name}
                  control={form.control}
                  name={f.name}
                  render={({ field }) =>
                    f.type === 'boolean' ? (
                      <div className={cx('flex items-end pb-2', f.span === 3 && 'sm:col-span-2 lg:col-span-3')}>
                        <div>
                          <FieldInput f={f} value={field.value} onChange={field.onChange} disabled={lockedFields.includes(f.name)} />
                          {f.help && <p className="mt-1 text-xs text-muted">{f.help}</p>}
                        </div>
                      </div>
                    ) : (
                      <Field label={f.label} htmlFor={`f-${f.name}`} required={f.required} error={errors[f.name]} help={f.help} className={cx(f.span === 3 && 'sm:col-span-2 lg:col-span-3', f.span === 2 && 'sm:col-span-2', f.type === 'textarea' && !f.span && 'sm:col-span-2 lg:col-span-3')}>
                        <FieldInput f={f} value={field.value} onChange={(v) => { field.onChange(v); applyAutofill(f.name, v); }} error={errors[f.name]} label={(record?._labels as Record<string, string> | undefined)?.[f.name]} disabled={lockedFields.includes(f.name)} refParams={refParams?.(f.name, {}, values)} suggestionItems={def.autofill?.from === f.name ? autofillItems : undefined} />
                      </Field>
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
        ),
      )}
      {extra}
      {formError && (
        <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p>{formError.message}</p>
            {formError.list && (
              <ul className="mt-1 list-disc ps-5">
                {formError.list.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      <div className="sticky bottom-16 z-10 -mx-1 flex flex-wrap justify-end gap-2 bg-white/90 px-1 py-2 backdrop-blur lg:bottom-0">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" loading={saving}>
          {submitLabel ?? (mode === 'create' ? `Save ${def.workflow ? 'draft' : lowerLabel(def.label)}` : 'Save changes')}
        </Button>
      </div>
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.reset?.()}
        title="Discard unsaved changes?"
        message={mode === 'create' && draftKey ? 'Your input is kept as a draft on this device and will be restored next time.' : 'Changes you made will be lost.'}
        confirmLabel="Leave page"
        tone="danger"
        onConfirm={() => blocker.proceed?.()}
      />
      <ConfirmDialog
        open={dupReason.open}
        onOpenChange={(o) => setDupReason({ open: o })}
        title="Possible duplicate"
        message={formError?.message ?? 'A similar record exists.'}
        requireReason
        reasonLabel="Why is this not a duplicate?"
        confirmLabel="Save anyway"
        onConfirm={(reason) => {
          setDupReason({ open: false });
          void submit({ duplicateReason: reason });
        }}
      />
    </form>
  );
}
