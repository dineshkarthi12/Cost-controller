/**
 * Ready-made list of materials for construction and interior fit-out (Indian practice), by trade:
 * civil and structure, paint, electrical (wiring, switchgear, lighting, earthing, power, solar, ELV),
 * plumbing and sanitary, HVAC, fire fighting and lifts, interior fit-out, and site consumables, tools
 * and safety. Sizes that are bought separately (pipes, cables, MCBs, steel sections) have one entry each;
 * brand, colour and design codes are added by the user.
 * Users pick from it on the Materials page ("Add from preset list") or get it as suggestions
 * while typing in the New material form; anything not in the list can still be typed by hand.
 *
 * Every entry carries an indicative rate (see MATERIAL_RATE_BASIS). It is a starting point only:
 * prices differ by city, brand, quantity and month, so the rate is offered as the standard rate when a
 * material is added and can be checked and corrected on the Material rates page (or before adding).
 *
 * Units are codes from the default unit list every organisation starts with
 * (NOS, M, RM, SQM, CUM, KG, MT, BAG, LTR, SET, LS).
 * Codes already published are never renamed, because organisations may have added them.
 * The entries live in one file per trade (materials-<trade>.ts).
 */
import type { MaterialPreset, PresetItem } from './materialPreset.js';
import { CIVIL_PRESETS } from './materials-civil.js';
import { PAINT_PRESETS } from './materials-paint.js';
import { ELECTRICAL_PRESETS } from './materials-electrical.js';
import { PLUMBING_PRESETS } from './materials-plumbing.js';
import { HVAC_FIRE_PRESETS } from './materials-hvac-fire.js';
import { INTERIOR_PRESETS } from './materials-interior.js';
import { SITE_PRESETS } from './materials-site.js';

export type { MaterialPreset } from './materialPreset.js';

/** What the indicative rates of the preset list mean. Shown next to the rates wherever they are offered. */
export const MATERIAL_RATE_BASIS =
  'Indicative supply rates in ₹ per unit: mid-range brand, delivered to site in Chennai / Tamil Nadu, excluding GST, at mid-2026 market prices. Check them against a current quotation before use.';

const TRADES: Array<[trade: string, items: PresetItem[]]> = [
  ['Civil', CIVIL_PRESETS],
  ['Paint', PAINT_PRESETS],
  ['Electrical', ELECTRICAL_PRESETS],
  ['Plumbing', PLUMBING_PRESETS],
  ['HVAC, Fire & Lifts', HVAC_FIRE_PRESETS],
  ['Interior Fit-out', INTERIOR_PRESETS],
  ['Site, Safety & Consumables', SITE_PRESETS],
];

export const MATERIAL_PRESETS: readonly MaterialPreset[] = TRADES.flatMap(([trade, items]) => items.map((m) => ({ ...m, trade })));

/** Trades of the preset list, in list order. */
export const MATERIAL_TRADES: readonly string[] = TRADES.map(([t]) => t);

/** Categories of the preset list, in list order. Offered as suggestions; any other category can be typed. */
export const MATERIAL_CATEGORIES: readonly string[] = [...new Set(MATERIAL_PRESETS.map((m) => m.category))];
