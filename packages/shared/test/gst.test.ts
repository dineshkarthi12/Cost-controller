import { describe, expect, it } from 'vitest';
import { gstinCheckChar, normaliseInvoiceNo, validateGstin, validatePan } from '../src/gst.js';

describe('GSTIN', () => {
  it('accepts real-format GSTINs with the right check digit', () => {
    // Check digits computed with GSTN's published mod-36 method.
    const base = '33AAACT0000A1Z';
    const g = base + gstinCheckChar(base);
    const r = validateGstin(g.toLowerCase());
    expect(r).toMatchObject({ ok: true, gstin: g, stateCode: '33', state: 'Tamil Nadu', pan: 'AAACT0000A' });
    expect(validateGstin('27AAPFU0939F1ZV').ok).toBe(true); // a commonly published sample GSTIN
  });
  it('explains what is wrong', () => {
    expect(validateGstin('33AAACT0000A1Z').error).toMatch(/15 characters/);
    expect(validateGstin('99AAACT0000A1Z5').error).toMatch(/state code 99/);
    const base = '33AAACT0000A1Z';
    const wrong = base + (gstinCheckChar(base) === 'A' ? 'B' : 'A');
    expect(validateGstin(wrong).error).toMatch(/check digit/);
  });
  it('checks PAN format and normalises invoice numbers', () => {
    expect(validatePan('aaack1234m').ok).toBe(true);
    expect(validatePan('AAAK1234M').ok).toBe(false);
    expect(normaliseInvoiceNo('SP/ULT-0140')).toBe(normaliseInvoiceNo('sp ult 140'));
    expect(normaliseInvoiceNo('INV-001/26')).toBe('INV126');
  });
});
