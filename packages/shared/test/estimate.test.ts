import { describe, expect, it } from 'vitest';
import { applyMarkups, compareEstimates, computeEstimate, markupFactor, splitItem, type EstimateItemInput } from '../src/index.js';

const pcc: EstimateItemInput = {
  id: 'a', itemCode: '1.02', description: 'PCC 1:4:8', section: 'Substructure', unit: 'Cum', qty: '100', unitRate: '4000',
  lines: [
    { component: 'MATERIAL', materialId: 'cement', coefficient: '3', rate: '400' }, // 1200
    { component: 'MATERIAL', materialId: 'sand', coefficient: '0.5', rate: '1600' }, // 800
    { component: 'LABOUR', coefficient: '1', rate: '1500' },
    { component: 'EQUIPMENT', coefficient: '1', rate: '500' },
  ],
};
const steel: EstimateItemInput = { id: 'b', itemCode: '2.02', description: 'Reinforcement', section: 'Superstructure', unit: 'MT', qty: '10', unitRate: '75000', lines: [{ component: 'MATERIAL', materialId: 'steel', coefficient: '1.03', rate: '60000' }, { component: 'LABOUR', coefficient: '1', rate: '13200' }] };
const paint: EstimateItemInput = { id: 'c', itemCode: '9.01', description: 'Painting', section: null, unit: 'Sqm', qty: '1000', unitRate: '120', category: 'SUBCONTRACT', lines: [] };
const loose: EstimateItemInput = { id: 'd', itemCode: '9.02', description: 'Misc', section: null, unit: 'LS', qty: '1', unitRate: '5000', lines: [] };
const M = { overheadPct: '0.08', contingencyPct: '0.02', profitPct: '0.10' };

describe('estimate', () => {
  it('markups: contingency and overhead on direct cost, profit on total cost', () => {
    expect(applyMarkups('1000000', M)).toEqual({ direct: '1000000.00', contingency: '20000.00', overhead: '80000.00', totalCost: '1100000.00', profit: '110000.00', total: '1210000.00' });
    expect(markupFactor(M)).toBe('1.21');
  });
  it('splits an item by its rate analysis, scaled to the BOQ rate', () => {
    expect(splitItem(pcc)).toEqual({ amount: '400000.00', split: { MATERIAL: '200000.00', LABOUR: '150000.00', EQUIPMENT: '50000.00' } });
    // BOQ rate 75000 vs analysis 75000 (61800 + 13200): steel material 618000
    expect(splitItem(steel).split).toEqual({ MATERIAL: '618000.00', LABOUR: '132000.00' });
    expect(splitItem(paint).split).toEqual({ SUBCONTRACT: '120000.00' });
    expect(splitItem(loose).split).toEqual({ UNANALYSED: '5000.00' });
  });
  it('totals, sections, coverage and cost per sqft', () => {
    const e = computeEstimate([pcc, steel, paint, loose], M, '5000');
    expect(e.totals).toMatchObject({ direct: '1275000.00', total: '1542750.00' });
    expect(e.byBucket).toMatchObject({ MATERIAL: '818000.00', LABOUR: '282000.00', EQUIPMENT: '50000.00', SUBCONTRACT: '120000.00', UNANALYSED: '5000.00' });
    expect(e.bySection).toEqual([{ section: 'Substructure', amount: '400000.00', items: 1 }, { section: 'Superstructure', amount: '750000.00', items: 1 }, { section: 'Other items', amount: '125000.00', items: 2 }]);
    expect(e.perSqft).toEqual({ direct: '255.00', total: '308.55' });
    expect(e.coverage).toEqual({ items: 4, analysed: 2, analysedAmount: '1150000.00' });
    expect(computeEstimate([pcc], M, null).perSqft).toBeNull();
  });
  it('what-if: steel +10 %, labour +5 %, profit 12 %', () => {
    const base = computeEstimate([pcc, steel, paint, loose], M, '5000');
    const w = computeEstimate([pcc, steel, paint, loose], M, '5000', { materials: { steel: '0.10' }, components: { LABOUR: '0.05' }, markups: { profitPct: '0.12' } });
    // steel material 618000 → 679800 (+61800); labour 282000 → 296100 (+14100)
    expect(w.totals.direct).toBe('1350900.00');
    expect(w.markups.profitPct).toBe('0.12');
    const c = compareEstimates(base, w);
    expect(c.totals.direct.difference).toBe('75900.00');
    expect(c.changed.map((x) => x.itemCode)).toEqual(['2.02', '1.02']);
    expect(c.changed[0]).toMatchObject({ fromRate: '75000', toRate: '81840', difference: '68400.00' }); // steel +61800, labour +6600
  });
  it('compares versions: changed, added and removed items', () => {
    const v1 = computeEstimate([pcc, loose], M, null);
    const v2 = computeEstimate([{ ...pcc, qty: '120' }, paint], M, null);
    const c = compareEstimates(v1, v2);
    expect(c.changed).toEqual([expect.objectContaining({ itemCode: '1.02', fromQty: '100', toQty: '120', difference: '80000.00' })]);
    expect(c.added.map((x) => x.itemCode)).toEqual(['9.01']);
    expect(c.removed.map((x) => x.itemCode)).toEqual(['9.02']);
  });
});

import { rupeesInWords } from '../src/index.js';
describe('amount in words', () => {
  it('Indian system', () => {
    expect(rupeesInWords('39506253.06')).toBe('Rupees Three Crore Ninety Five Lakh Six Thousand Two Hundred Fifty Three and Six Paise Only');
    expect(rupeesInWords('100000')).toBe('Rupees One Lakh Only');
    expect(rupeesInWords('1250000000')).toBe('Rupees One Hundred Twenty Five Crore Only');
    expect(rupeesInWords('0.5')).toBe('Rupees Zero and Fifty Paise Only');
  });
});
