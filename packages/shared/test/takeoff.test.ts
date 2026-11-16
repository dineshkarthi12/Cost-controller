import { describe, expect, it } from 'vitest';
import { nextRevision, takeoffDifference, takeoffLineQty, takeoffTotals } from '../src/index.js';

describe('quantity take-off (measurement sheet)', () => {
  it('multiplies only the dimensions entered', () => {
    expect(takeoffLineQty({ nos: 2, length: '4.5', width: '0.23', depth: '3' })).toMatchObject({ quantity: '6.210', signed: '6.210', formula: 'Nos 2 × L 4.5 × W 0.23 × D 3' });
    expect(takeoffLineQty({ length: '12.5', width: '4' }).quantity).toBe('50.000');
    expect(() => takeoffLineQty({})).toThrow();
  });
  it('deductions are subtracted from the total', () => {
    const door = takeoffLineQty({ nos: 2, length: '1', width: '2.1', isDeduction: true });
    expect(door).toMatchObject({ quantity: '4.200', signed: '-4.200', formula: 'Deduct Nos 2 × L 1 × W 2.1' });
    expect(takeoffTotals([{ quantity: '50' }, { quantity: '12.5' }, { quantity: door.quantity, isDeduction: true }])).toEqual({ gross: '62.500', deductions: '4.200', net: '58.300' });
    expect(takeoffTotals([])).toEqual({ gross: '0.000', deductions: '0.000', net: '0.000' });
  });
  it('compares with the BOQ quantity', () => {
    expect(takeoffDifference('58.3', '55')).toEqual({ difference: '3.300', pct: '0.0600' });
    expect(takeoffDifference('10', '0').pct).toBeNull();
  });
  it('tender revision labels', () => {
    expect(nextRevision(['R9'])).toBe('R10');
  });
});
