/**
 * Quick periods for reports, in the device's local calendar. Weeks run Monday to Sunday and the
 * financial year April to March, as used in India.
 */
export type RangePreset = 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'thisQuarter' | 'thisFy' | 'lastFy';
export type AsOfPreset = 'today' | 'endLastMonth';

export const RANGE_PRESETS: Array<{ key: RangePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'thisWeek', label: 'This week' },
  { key: 'lastWeek', label: 'Last week' },
  { key: 'thisMonth', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'thisQuarter', label: 'This quarter' },
  { key: 'thisFy', label: 'This financial year' },
  { key: 'lastFy', label: 'Last financial year' },
];
export const AS_OF_PRESETS: Array<{ key: AsOfPreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'endLastMonth', label: 'End of last month' },
];

export function isoLocal(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const day = (y: number, m: number, d: number) => new Date(y, m, d);

export function rangeOf(key: RangePreset, now = new Date()): { from: string; to: string } {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const monday = day(y, m, d - ((now.getDay() + 6) % 7));
  const fyStart = m >= 3 ? y : y - 1;
  const q = Math.floor(((m + 9) % 12) / 3); // financial quarter: Apr–Jun = 0
  const qStart = day(fyStart, 3 + q * 3, 1);
  const r = (a: Date, b: Date) => ({ from: isoLocal(a), to: isoLocal(b) });
  switch (key) {
    case 'today':
      return r(now, now);
    case 'yesterday':
      return r(day(y, m, d - 1), day(y, m, d - 1));
    case 'thisWeek':
      return r(monday, day(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6));
    case 'lastWeek':
      return r(day(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7), day(monday.getFullYear(), monday.getMonth(), monday.getDate() - 1));
    case 'thisMonth':
      return r(day(y, m, 1), day(y, m + 1, 0));
    case 'lastMonth':
      return r(day(y, m - 1, 1), day(y, m, 0));
    case 'thisQuarter':
      return r(qStart, day(qStart.getFullYear(), qStart.getMonth() + 3, 0));
    case 'thisFy':
      return r(day(fyStart, 3, 1), day(fyStart + 1, 2, 31));
    case 'lastFy':
      return r(day(fyStart - 1, 3, 1), day(fyStart, 2, 31));
  }
}

export function asOfOf(key: AsOfPreset, now = new Date()) {
  return key === 'today' ? isoLocal(now) : isoLocal(day(now.getFullYear(), now.getMonth(), 0));
}

export function matchingRange(from: string, to: string, now = new Date()): RangePreset | null {
  return RANGE_PRESETS.find((p) => {
    const r = rangeOf(p.key, now);
    return r.from === from && r.to === to;
  })?.key ?? null;
}
