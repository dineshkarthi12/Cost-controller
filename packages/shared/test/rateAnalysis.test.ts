import { describe, expect, it } from 'vitest';
import { labourNormRate, netPoRate, rateAnalysisTotals, rateLineAmount } from '../src/index.js';

describe('rate analysis', () => {
  it('line amount = coefficient × (1 + wastage) × rate', () => {
    expect(rateLineAmount({ coefficient: '3.2', wastagePct: '0.02', rate: '395' })).toEqual({ qtyWithWastage: '3.264', amount: '1289.28' });
    expect(rateLineAmount({ coefficient: '0.47', rate: '1250' }).amount).toBe('587.50');
  });
  it('totals by component (PCC 1:4:8 per cum)', () => {
    const t = rateAnalysisTotals([
      { component: 'MATERIAL', coefficient: '3.2', wastagePct: '0.02', rate: '395' }, // cement bags
      { component: 'MATERIAL', coefficient: '0.47', rate: '1250' }, // sand
      { component: 'MATERIAL', coefficient: '0.94', rate: '1450' }, // 40 mm aggregate
      { component: 'LABOUR', coefficient: '1', rate: '650' },
      { component: 'EQUIPMENT', coefficient: '1', rate: '120' },
    ]);
    expect(t).toEqual({ total: '4009.78', byComponent: { MATERIAL: '3239.78', LABOUR: '650.00', EQUIPMENT: '120.00' } });
  });
  it('labour per unit from a productivity norm and day rates', () => {
    expect(labourNormRate({ outputPerDay: '1.5', masonsPerCrew: 1, helpersPerCrew: 2 }, { masonDayRate: '1300', helperDayRate: '1000' })).toBe('2200.0000');
    expect(labourNormRate({ outputPerDay: '0', masonsPerCrew: 1, helpersPerCrew: 1 }, { masonDayRate: '1300', helperDayRate: '1000' })).toBe('0.0000');
  });
  it('PO rate net of discount', () => {
    expect(netPoRate('400', '0.025')).toBe('390.0000');
  });
});
