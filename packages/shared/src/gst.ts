/** Indian GST helpers: GSTIN / PAN format and checksum, state codes, invoice-number matching. */

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '25': 'Daman & Diu', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '28': 'Andhra Pradesh (old)', '29': 'Karnataka',
  '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

/** The 15th character of a GSTIN, computed from the first 14 (GSTN's mod-36 check). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]);
    if (v < 0) return '';
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export interface GstinCheck {
  ok: boolean;
  /** Normalised (upper case, no spaces). */
  gstin: string;
  error?: string;
  stateCode?: string;
  state?: string;
  pan?: string;
}

/** Checks the format, state code and check digit of a GSTIN. */
export function validateGstin(input: string): GstinCheck {
  const g = (input ?? '').replace(/\s+/g, '').toUpperCase();
  if (g.length !== 15) return { ok: false, gstin: g, error: 'A GSTIN has 15 characters' };
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { ok: false, gstin: g, error: 'Not a GSTIN: expected 2-digit state, PAN, entity number, Z and a check character' };
  const stateCode = g.slice(0, 2);
  if (!GST_STATES[stateCode]) return { ok: false, gstin: g, error: `Unknown state code ${stateCode}` };
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return { ok: false, gstin: g, error: 'The last character (check digit) does not match — check for a typing mistake' };
  return { ok: true, gstin: g, stateCode, state: GST_STATES[stateCode], pan: g.slice(2, 12) };
}

/** PAN format: 5 letters, 4 digits, 1 letter (4th letter is the holder type: P person, C company, F firm…). */
export function validatePan(input: string): { ok: boolean; pan: string; error?: string } {
  const p = (input ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/.test(p)) return { ok: false, pan: p, error: 'Not a PAN: expected 5 letters, 4 digits and a letter (e.g. AAACK1234M)' };
  return { ok: true, pan: p };
}

/** Invoice numbers as compared with GSTR-2B: upper case, without spaces, slashes, dashes or leading zeros of each part. */
export function normaliseInvoiceNo(no: string): string {
  return (no ?? '')
    .toUpperCase()
    .split(/[\s/\\\-_.]+/)
    .filter(Boolean)
    .map((p) => p.replace(/^0+(?=\d)/, ''))
    .join('');
}
