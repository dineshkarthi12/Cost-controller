import { useState, type ReactNode } from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { IconButton, cx } from '../../components/ui';

/**
 * Building blocks for the "Aurora glass" dashboard: frosted cards on a soft
 * multi-colour background, a gradient hero tile and bullet charts.
 */

export type GlassTone = 'plain' | 'hero' | 'danger' | 'success' | 'warning';

const TONES: Record<GlassTone, string> = {
  plain: 'glass',
  hero: 'glass-hero text-white',
  danger: 'glass glass-tint-danger',
  success: 'glass glass-tint-success',
  warning: 'glass glass-tint-warning',
};

export function GlassCard({
  title,
  subtitle,
  icon,
  iconClass,
  badge,
  actions,
  tone = 'plain',
  className,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  iconClass?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  tone?: GlassTone;
  className?: string;
  children: ReactNode;
}) {
  const onColour = tone === 'hero';
  return (
    <section className={cx('flex min-w-0 flex-col rounded-[20px] p-4 sm:p-5', TONES[tone], className)}>
      <header className="mb-3 flex items-center gap-3">
        {icon && (
          <span
            className={cx(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl [&>svg]:h-[18px] [&>svg]:w-[18px]',
              onColour ? 'bg-white/20 text-white' : 'bg-white text-navy-700 shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.04)]',
              iconClass,
            )}
            aria-hidden
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 className={cx('truncate text-sm font-semibold', onColour ? 'text-white' : 'text-ink')}>{title}</h2>
          {subtitle && <p className={cx('truncate text-xs', onColour ? 'text-white/70' : 'text-muted')}>{subtitle}</p>}
        </div>
        {(badge || actions) && (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {badge}
            {actions}
          </div>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

export type PillTone = 'good' | 'warn' | 'bad' | 'info' | 'neutral' | 'onColour';
const PILL: Record<PillTone, string> = {
  good: 'bg-emerald-50 text-emerald-700',
  warn: 'bg-amber-50 text-amber-800',
  bad: 'bg-red-50 text-red-700',
  info: 'bg-brand-50 text-navy-700',
  neutral: 'bg-slate-100 text-slate-700',
  onColour: 'bg-white/20 text-white',
};

export function Pill({ tone = 'neutral', children, className }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-semibold', PILL[tone], className)}>{children}</span>;
}

/** Colour of a cost alert, shared by the hero, EAC tile and category rows. */
export function alertTone(alert: string | null | undefined): PillTone {
  return alert === 'CRITICAL' ? 'bad' : alert === 'WARNING' ? 'warn' : 'good';
}

const pct = (v: number, max: number) => `${Math.max(0, Math.min(100, max > 0 ? (v / max) * 100 : 0))}%`;

/**
 * Bullet chart: incurred (solid) + committed (lighter) bars against a budget
 * tick, with the forecast shown as a diamond. All values share one scale.
 */
export function Bullet({
  incurred,
  committed = 0,
  budget,
  forecast,
  max,
  onColour = false,
  size = 'md',
  label,
  incurredClass,
  committedClass,
}: {
  incurred: number;
  committed?: number;
  budget?: number;
  forecast?: number;
  max: number;
  onColour?: boolean;
  size?: 'sm' | 'md';
  label: string;
  incurredClass?: string;
  committedClass?: string;
}) {
  const over = forecast !== undefined && budget !== undefined && forecast > budget;
  const h = size === 'sm' ? 'h-5' : 'h-7';
  const bar = size === 'sm' ? 'top-1.5 h-2' : 'top-2 h-3';
  return (
    <div className={cx('relative w-full', h)} role="img" aria-label={label}>
      <div className={cx('absolute inset-0 rounded-md', onColour ? 'bg-white/20' : 'bg-slate-100')} />
      <div className={cx('absolute left-0 rounded-l', bar, incurredClass ?? (onColour ? 'bg-white' : 'bg-gradient-to-r from-[#2a78d6] to-[#6250d6]'))} style={{ width: pct(incurred, max) }} />
      {committed > 0 && <div className={cx('absolute rounded-r', bar, committedClass ?? (onColour ? 'bg-[#ffa47a]' : 'bg-[#9fc3ef]'))} style={{ left: pct(incurred, max), width: pct(committed, max) }} />}
      {budget !== undefined && <div className={cx('absolute -bottom-0.5 -top-0.5 w-[3px] -translate-x-1/2 rounded-sm', onColour ? 'bg-white' : 'bg-ink')} style={{ left: pct(budget, max) }} />}
      {forecast !== undefined && (
        <div
          className={cx('absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border-2', onColour ? 'border-white' : 'border-white', over ? 'bg-red-500' : 'bg-emerald-500')}
          style={{ left: pct(forecast, max) }}
        />
      )}
    </div>
  );
}

/** Legend for bullet charts — identity never relies on colour alone. */
export function BulletKey({ onColour = false, committed = true }: { onColour?: boolean; committed?: boolean }) {
  const text = onColour ? 'text-white/80' : 'text-muted';
  return (
    <ul className={cx('flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px]', text)} aria-label="Legend">
      <li className="flex items-center gap-1.5">
        <span className={cx('h-2 w-2.5 rounded-sm', onColour ? 'bg-white' : 'bg-gradient-to-r from-[#2a78d6] to-[#6250d6]')} />
        Incurred
      </li>
      {committed && (
        <li className="flex items-center gap-1.5">
          <span className={cx('h-2 w-2.5 rounded-sm', onColour ? 'bg-[#ffa47a]' : 'bg-[#9fc3ef]')} />
          Committed
        </li>
      )}
      <li className="flex items-center gap-1.5">
        <span className={cx('h-3 w-[3px] rounded-sm', onColour ? 'bg-white' : 'bg-ink')} />
        Budget
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-2 w-2 rotate-45 rounded-[1px] bg-red-500" />
        Forecast over
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-2 w-2 rotate-45 rounded-[1px] bg-emerald-500" />
        Forecast within
      </li>
    </ul>
  );
}

/** Small stat box used inside tiles. */
export function Stat({ label, value, onColour = false, valueClass }: { label: string; value: ReactNode; onColour?: boolean; valueClass?: string }) {
  return (
    <div className={cx('min-w-0 rounded-xl border px-3 py-2', onColour ? 'border-white/20 bg-white/10' : 'border-white bg-white/70')}>
      <p className={cx('truncate text-[11px]', onColour ? 'text-white/70' : 'text-muted')}>{label}</p>
      <p className={cx('truncate text-[15px] font-bold tabular-nums', valueClass)}>{value}</p>
    </div>
  );
}

/** Simple two-line meter with a planned marker (progress tile). */
export function Meter({ label, value, planned, barClass }: { label: string; value: number | null; planned?: number | null; barClass: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs text-muted">
        <span>{label}</span>
        <b className="tabular-nums text-ink">{value === null ? '—' : `${value.toFixed(1)}%`}</b>
      </div>
      <div className="relative mt-1.5 h-3.5" role="img" aria-label={`${label} ${value === null ? 'not available' : `${value.toFixed(1)}%`}${planned != null ? `, planned ${planned.toFixed(1)}%` : ''}`}>
        <div className="absolute inset-0 rounded-md bg-slate-100" />
        <div className={cx('absolute left-0 top-[3px] h-2 rounded', barClass)} style={{ width: pct(value ?? 0, 100) }} />
        {planned != null && <div className="absolute -bottom-0.5 -top-0.5 w-[3px] -translate-x-1/2 rounded-sm bg-ink" style={{ left: pct(planned, 100) }} />}
      </div>
    </div>
  );
}

/** Glass card with a chart/table toggle so chart data is never colour-only. */
export function GlassChartCard({
  table,
  chart,
  legend,
  ...card
}: Omit<Parameters<typeof GlassCard>[0], 'children' | 'actions'> & {
  chart: ReactNode;
  legend?: ReactNode;
  table: { columns: string[]; rows: Array<Array<ReactNode>> };
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <GlassCard
      {...card}
      actions={
        <IconButton label={asTable ? 'Show chart' : 'Show as table'} onClick={() => setAsTable(!asTable)} className="h-8 w-8 hover:bg-white/80">
          {asTable ? <BarChart3 className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}
        </IconButton>
      }
    >
      {asTable ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-xs">
            <thead>
              <tr>
                {table.columns.map((c, i) => (
                  <th key={c} className={cx('border-b border-line py-1.5 font-semibold text-muted', i ? 'text-right' : 'text-left')}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={cx('border-b border-line/70 py-1.5', j && 'text-right tabular-nums')}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {legend && <div className="mb-2">{legend}</div>}
          {chart}
        </>
      )}
    </GlassCard>
  );
}
