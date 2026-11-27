import type { KeyboardEvent, ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { cx, EmptyState, ErrorState, LoadingBlock, Menu, Button, Pagination } from '../ui';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
  className?: string;
  /** Hide on small screens (row is still accessible via detail view). */
  hideOnMobile?: boolean;
  width?: string;
  /** Long text: cut to one line with an ellipsis; `title` gives the full text on hover. */
  truncate?: boolean;
  /** Allow the cell to wrap (cells stay on one line by default). */
  wrap?: boolean;
  title?: (row: T) => string | undefined;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  onRowClick?: (row: T) => void;
  sort?: { field: string; dir: 'asc' | 'desc' };
  onSort?: (field: string) => void;
  empty?: { title: string; description?: string; action?: ReactNode };
  pagination?: { page: number; pageSize: number; total: number; onPage: (p: number) => void; extra?: ReactNode };
  /** Rows for <tfoot>; they stick to the bottom of the scroll area (totals). */
  footer?: ReactNode;
  dense?: boolean;
  /** Renders each row as a card below the `sm` breakpoint. */
  mobileCard?: (row: T) => ReactNode;
  caption?: string;
  /** Limit the height so the header and totals stay visible while rows scroll (default true). */
  scroll?: boolean;
  /** Height cap for the scroll area (CSS length); defaults to most of the viewport. */
  maxHeight?: string;
  /** Checkbox column; Space toggles the focused row. */
  selection?: { selected: ReadonlySet<string>; onChange: (next: Set<string>) => void };
  /** Row shown in a side panel: highlighted with a left accent. */
  activeKey?: string | null;
}

const ALIGN = { left: 'text-start', right: 'text-end', center: 'text-center' } as const;

/** Moves focus to the previous/next focusable row with the arrow keys. */
function moveRowFocus(e: KeyboardEvent<HTMLTableRowElement>) {
  const target = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null;
  if (target instanceof HTMLElement && target.tabIndex >= 0) {
    e.preventDefault();
    target.focus();
  }
}

export function DataTable<T>({ columns, rows, rowKey, loading, error, onRetry, onRowClick, sort, onSort, empty, pagination, footer, dense, mobileCard, caption, scroll = true, selection, activeKey, maxHeight }: DataTableProps<T>) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (loading && !rows) return <LoadingBlock rows={6} />;
  if (!rows || rows.length === 0) return <EmptyState title={empty?.title ?? 'No records yet'} description={empty?.description} action={empty?.action} />;
  return (
    <div>
      {mobileCard && (
        <ul className="divide-y divide-slate-100 sm:hidden">
          {rows.map((r) => (
            <li key={rowKey(r)}>
              <button className="block w-full px-4 py-2.5 text-start active:bg-slate-50" onClick={() => onRowClick?.(r)}>
                {mobileCard(r)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div tabIndex={0} className={cx('overflow-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-200', scroll && !maxHeight && 'max-h-[calc(100dvh-15rem)]', scroll && 'min-h-[12rem]', mobileCard && 'hidden sm:block')} style={scroll && maxHeight ? { maxHeight } : undefined}>
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="sticky top-0 z-20">
            <tr>
              {selection && (
                <th scope="col" className="sticky start-0 z-20 h-9 w-10 border-b border-line bg-slate-50 ps-3.5 pe-1">
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-[#1f5fbf]"
                    checked={rows.length > 0 && rows.every((r) => selection.selected.has(rowKey(r)))}
                    onChange={(e) => {
                      const next = new Set(selection.selected);
                      for (const r of rows) {
                        if (e.target.checked) next.add(rowKey(r));
                        else next.delete(rowKey(r));
                      }
                      selection.onChange(next);
                    }}
                  />
                </th>
              )}
              {columns.map((c, i) => {
                const active = sort?.field === c.key;
                const align = c.align ?? 'left';
                return (
                  <th
                    key={c.key}
                    scope="col"
                    style={{ width: c.width }}
                    title={c.truncate && typeof c.header === 'string' ? c.header : undefined}
                    aria-sort={active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={cx(
                      'h-9 whitespace-nowrap border-b border-line bg-slate-50 px-2.5 text-[11.5px] font-semibold normal-case tracking-normal text-muted',
                      ALIGN[align],
                      i === 0 && !selection && 'sticky start-0 z-10',
                      c.truncate && 'max-w-[10rem] truncate xl:max-w-[11rem]',
                      c.hideOnMobile && 'hidden md:table-cell',
                      c.className,
                    )}
                  >
                    {c.sortable && onSort ? (
                      <button className={cx('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')} onClick={() => onSort(c.key)}>
                        {c.header}
                        {active ? sort?.dir === 'asc' ? <ArrowUp className="h-3 w-3 text-brand-600" /> : <ArrowDown className="h-3 w-3 text-brand-600" /> : <ChevronsUpDown className="h-3 w-3 opacity-40" />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const key = rowKey(r);
              const picked = selection?.selected.has(key);
              const active = activeKey === key;
              const toggle = () => {
                if (!selection) return;
                const next = new Set(selection.selected);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                selection.onChange(next);
              };
              const cellBg = active ? 'bg-[#eaf2fd]' : picked ? 'bg-[#f6f9ff]' : 'bg-white';
              return (
              <tr
                key={key}
                aria-selected={selection ? picked : undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                onKeyDown={onRowClick || selection ? (e) => (e.key === 'Enter' && onRowClick ? onRowClick(r) : e.key === ' ' && selection ? (e.preventDefault(), toggle()) : moveRowFocus(e)) : undefined}
                tabIndex={onRowClick || selection ? 0 : undefined}
                className={cx('group', onRowClick && 'cursor-pointer focus:outline-none')}
              >
                {selection && (
                  <td className={cx('sticky start-0 z-[1] h-9 w-10 border-b border-slate-100 ps-3.5 pe-1', cellBg, 'group-hover:bg-[#f4f8fe]', active && 'shadow-[inset_3px_0_0_#1f5fbf] rtl:shadow-[inset_-3px_0_0_#1f5fbf]')} onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label="Select row" className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-[#1f5fbf]" checked={!!picked} onChange={toggle} />
                  </td>
                )}
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    title={c.title?.(r)}
                    className={cx(
                      'border-b border-slate-100 px-2.5 align-middle text-ink',
                      cellBg,
                      dense ? 'h-8' : 'h-9',
                      onRowClick && 'group-hover:bg-[#f4f8fe] group-focus:bg-[#eaf2fd]',
                      ALIGN[c.align ?? 'left'],
                      c.align === 'right' && 'tabular-nums',
                      !c.wrap && 'whitespace-nowrap',
                      c.truncate && 'max-w-[10rem] truncate xl:max-w-[11rem]',
                      i === 0 && !selection && cx('sticky start-0 z-[1] group-focus:shadow-[inset_3px_0_0_#1f5fbf] rtl:group-focus:shadow-[inset_-3px_0_0_#1f5fbf]', active && 'shadow-[inset_3px_0_0_#1f5fbf] rtl:shadow-[inset_-3px_0_0_#1f5fbf]'),
                      c.hideOnMobile && 'hidden md:table-cell',
                      c.className,
                    )}
                  >
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
              );
            })}
          </tbody>
          {footer && <tfoot className="[&_td]:sticky [&_td]:bottom-0 [&_td]:z-10 [&_td]:h-10 [&_td]:whitespace-nowrap [&_td]:border-t [&_td]:border-line [&_td]:bg-slate-50 [&_td]:px-3 [&_td]:font-semibold [&_td]:tabular-nums">{footer}</tfoot>}
        </table>
      </div>
      {pagination && <Pagination {...pagination} />}
    </div>
  );
}

export function ExportMenu({ onExport, disabled }: { onExport: (format: 'csv' | 'xlsx' | 'pdf') => void; disabled?: boolean }) {
  return (
    <Menu
      trigger={
        <Button variant="outline" size="md" icon={<Download className="h-4 w-4" />} disabled={disabled}>
          Export
        </Button>
      }
      items={[
        { label: 'Excel (.xlsx)', icon: <FileSpreadsheet className="h-4 w-4" />, onSelect: () => onExport('xlsx') },
        { label: 'CSV', icon: <FileText className="h-4 w-4" />, onSelect: () => onExport('csv') },
        { label: 'PDF', icon: <FileText className="h-4 w-4" />, onSelect: () => onExport('pdf') },
      ]}
    />
  );
}

/** Client-side CSV export of the rows currently loaded (used for simple registers). */
export function downloadCsv(filename: string, columns: Array<{ key: string; label: string }>, rows: Array<Record<string, unknown>>) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = '﻿' + [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5', className)}>{children}</div>;
}
