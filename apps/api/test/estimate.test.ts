/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma, setupWorld, type World } from './helpers.js';

let w: World;
let tender: any;
let W: string;
let E: string;
const items: Record<string, any> = {};
let steel: any;

beforeAll(async () => {
  w = await setupWorld();
  steel = await w.c.admin.ok.post('/org/r/materials', { code: `STL-${w.tag}`, name: 'TMT steel', category: 'Steel', unit: 'MT', standardRate: '60000' });
  tender = await w.c.est.ok.post('/tenders', { name: 'Estimate test villa', clientName: 'Client', projectType: 'RESIDENTIAL', builtUpArea: '5000', dueDate: '2099-01-01', estimatorId: w.users.est.id });
  W = `/projects/${tender.workspaceId}`;
  E = `${W}/estimate`;
  const sub = (await w.c.est.ok.get(`${W}/lookups/costCodes?q=04-100`))[0];
  const add = async (itemCode: string, description: string, section: string | null, unit: string, qty: string, rate: string, costCodeId: string | null = null) =>
    (items[itemCode] = await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode, description, section, unit, contractQty: qty, unitRate: rate, costCodeId }));
  await add('1.02', 'PCC 1:4:8', 'Substructure', 'Cum', '100', '0');
  await add('2.02', 'Reinforcement steel', 'Superstructure', 'MT', '10', '0');
  await add('9.01', 'Painting', null, 'Sqm', '1000', '120', sub.value); // subcontract cost code, no analysis
  await add('9.02', 'Miscellaneous', null, 'LS', '1', '5000'); // nothing to classify it by
  await w.c.est.ok.put(`${W}/rate-analysis/${items['1.02'].id}`, {
    rateFromAnalysis: true,
    lines: [
      { component: 'MATERIAL', materialId: w.cement.id, description: 'Cement', coefficient: '3', rateSource: 'MANUAL', rate: '400' },
      { component: 'MATERIAL', description: 'Sand', coefficient: '0.5', rateSource: 'MANUAL', rate: '1600' },
      { component: 'LABOUR', description: 'Gang', coefficient: '1', rateSource: 'MANUAL', rate: '1500' },
      { component: 'EQUIPMENT', description: 'Mixer', coefficient: '1', rateSource: 'MANUAL', rate: '500' },
    ],
  });
  await w.c.est.ok.put(`${W}/rate-analysis/${items['2.02'].id}`, {
    rateFromAnalysis: true,
    lines: [
      { component: 'MATERIAL', materialId: steel.id, description: 'Steel', coefficient: '1.03', rateSource: 'AUTO' }, // 61800
      { component: 'LABOUR', description: 'Bar bending', coefficient: '1', rateSource: 'MANUAL', rate: '13200' },
    ],
  });
});

describe('estimate summary', () => {
  it('direct cost split by component, default markups, cost per sqft', async () => {
    const r = await w.c.est.ok.get(E);
    const e = r.estimate;
    // direct 400000 + 750000 + 120000 + 5000; contingency 3 %, overhead 8 % on direct; profit 10 % on cost
    expect(e.markups).toEqual({ overheadPct: '0.08', contingencyPct: '0.03', profitPct: '0.1' });
    expect(e.totals).toEqual({ direct: '1275000.00', contingency: '38250.00', overhead: '102000.00', totalCost: '1415250.00', profit: '141525.00', total: '1556775.00' });
    expect(e.byBucket).toMatchObject({ MATERIAL: '818000.00', LABOUR: '282000.00', EQUIPMENT: '50000.00', SUBCONTRACT: '120000.00', UNANALYSED: '5000.00' });
    expect(e.perSqft).toEqual({ direct: '255.00', total: '311.36' });
    expect(e.coverage).toMatchObject({ items: 4, analysed: 2 });
    expect(r.materialsUsed.map((m: any) => m.id)).toEqual([steel.id, w.cement.id]); // by value: steel first
    expect(r.tender).toMatchObject({ id: tender.id });
  });

  it('markups are set per project; a tender workspace keeps its tender in step', async () => {
    expect((await w.c.qs.get(E)).status).toBe(404); // not a member of the tender workspace
    expect((await w.c.se.put(`${w.P}/estimate/settings`, { overheadPct: '0.1', contingencyPct: '0.03', profitPct: '0.1' })).status).toBe(403); // site engineer views only
    expect((await w.c.est.put(`${E}/settings`, { overheadPct: '1.5', contingencyPct: '0', profitPct: '0' })).status).toBe(422);
    const r = await w.c.est.ok.put(`${E}/settings`, { overheadPct: '0.1', contingencyPct: '0.03', profitPct: '0.1', builtUpArea: '5000' });
    expect(r.estimate.totals.total).toBe('1584825.00'); // × 1.13 × 1.10
    const t = await w.c.est.ok.get(`/tenders/${tender.id}`);
    expect(t).toMatchObject({ boqValue: '1275000.00', estimateValue: '1584825.00', builtUpArea: '5000' });
  });
});

describe('what-if', () => {
  it('steel +10 %: only items that use steel move; nothing is saved', async () => {
    const r = await w.c.est.ok.post(`${E}/what-if`, { materials: { [steel.id]: '0.1' } });
    // steel material 618000 → 679800
    expect(r.comparison.totals.direct).toEqual({ from: '1275000.00', to: '1336800.00', difference: '61800.00' });
    expect(r.whatIf.totals.total).toBe('1661642.40'); // 1336800 × 1.243
    expect(r.comparison.changed.map((c: any) => c.itemCode)).toEqual(['2.02']);
    expect(r.comparison.changed[0]).toMatchObject({ fromRate: '75000', toRate: '81180' });
    expect(r.itemsWithoutAnalysis).toBe(2);
    expect((await w.c.est.ok.get(E)).estimate.totals.direct).toBe('1275000.00');
  });

  it('labour +5 % with profit at 12 %', async () => {
    const r = await w.c.admin.ok.post(`${E}/what-if`, { components: { LABOUR: '0.05' }, markups: { profitPct: '0.12' } });
    expect(r.comparison.totals.direct.difference).toBe('14100.00'); // 282000 × 5 %
    expect(r.whatIf.markups.profitPct).toBe('0.12');
    expect((await w.c.est.post(`${E}/what-if`, { components: { LABOUR: '-2' } })).status).toBe(422);
  });
});

describe('versions', () => {
  it('saves v1, v2… and compares them item by item', async () => {
    const v1 = await w.c.est.ok.post(`${E}/versions`, { label: 'First cut' });
    expect(v1).toMatchObject({ versionNo: 1, grandTotal: '1584825' });
    await w.c.est.ok.patch(`${W}/r/boqItems/${items['9.01'].id}`, { contractQty: '1200' });
    await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '9.03', description: 'Site cleaning', unit: 'LS', contractQty: '1', unitRate: '2000' });
    const v2 = await w.c.est.ok.post(`${E}/versions`, { label: 'After addendum 1', note: 'Painting area revised' });
    expect(v2.versionNo).toBe(2);
    const c = await w.c.est.ok.get(`${E}/compare?from=${v1.id}&to=${v2.id}`);
    expect(c).toMatchObject({ from: 'v1 · First cut', to: 'v2 · After addendum 1' });
    expect(c.totals.direct.difference).toBe('26000.00');
    expect(c.changed).toEqual([expect.objectContaining({ itemCode: '9.01', fromQty: '1000', toQty: '1200', difference: '24000.00' })]);
    expect(c.added.map((x: any) => x.itemCode)).toEqual(['9.03']);
    expect(c.removed).toEqual([]);
    // Against the current estimate: nothing changed since v2.
    const now = await w.c.est.ok.get(`${E}/compare?from=${v2.id}&to=current`);
    expect(now.changed).toEqual([]);
    expect(now.totals.total.difference).toBe('0.00');
    const list = await w.c.est.ok.get(E);
    expect(list.versions.map((v: any) => v.versionNo)).toEqual([2, 1]);
  });
});

describe('past project compare', () => {
  it('cost per sqft of tenders and projects of the same type', async () => {
    const other = await w.c.est.ok.post('/tenders', { name: 'Older villa', clientName: 'X', projectType: 'RESIDENTIAL', builtUpArea: '10000', dueDate: '2099-01-01' });
    await w.c.est.ok.post(`/tenders/${other.id}/status`, { status: 'SUBMITTED', submittedValue: '3000000' });
    await w.c.est.ok.post('/tenders', { name: 'Warehouse', clientName: 'Y', projectType: 'INDUSTRIAL', builtUpArea: '20000', dueDate: '2099-01-01' });
    await w.c.admin.ok.patch(`/projects/${w.project.id}`, { projectType: 'RESIDENTIAL', builtUpArea: '50000' });
    const b = await w.c.admin.ok.get(`${E}/benchmarks`);
    expect(b.projectType).toBe('RESIDENTIAL');
    expect(b.rows.map((r: any) => [r.kind, r.perSqft])).toEqual([['TENDER', '300.00'], ['PROJECT', '400.00']]); // 3.0 M / 10000; 20 M / 50000
    expect(b.rows[1].eacPerSqft).not.toBeNull();
    expect(b.summary).toMatchObject({ count: 2, min: '300.00', max: '400.00', average: '350.00' });
    const mine = (await w.c.est.ok.get(E)).estimate.perSqft.total;
    expect(b.thisPerSqft).toBe(mine);
    expect(Number(b.summary.thisVsAverage)).toBeCloseTo((Number(mine) - 350) / 350, 3);
  });
});

describe('estimate of a live project', () => {
  it('works on the BOQ of any project; markups default to zero', async () => {
    const r = await w.c.qs.ok.get(`${w.P}/estimate`);
    expect(r.estimate.markups).toEqual({ overheadPct: '0', contingencyPct: '0', profitPct: '0' });
    expect(r.tender).toBeNull();
    expect(await prisma.estimateVersion.count({ where: { projectId: w.project.id } })).toBe(0);
  });
});
