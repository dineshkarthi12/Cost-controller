/** One entry of the ready-made material list (see materials.ts). */
export interface MaterialPreset {
  code: string;
  name: string;
  category: string;
  unit: string;
  specification?: string;
  /** Indicative supply rate in ₹ per `unit`, on the basis described by MATERIAL_RATE_BASIS. */
  rate: number;
  /** Trade the category belongs to (Civil, Paint, Electrical, Plumbing, …). */
  trade: string;
}

/** A preset as written in the trade files; the trade is added when the list is put together. */
export type PresetItem = Omit<MaterialPreset, 'trade'>;

/** Builds the presets of one category and unit from [code, name, rate, specification?] rows. */
export const p = (category: string, unit: string, items: Array<[code: string, name: string, rate: number, specification?: string]>): PresetItem[] =>
  items.map(([code, name, rate, specification]) => ({ code, name, category, unit, rate, ...(specification ? { specification } : {}) }));
