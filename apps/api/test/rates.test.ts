/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { approvedPo, prisma, setupWorld, type World } from './helpers.js';

let w: World;
let norm: any;
let sand: any;
let pcc: any; // library rate
let W: string; // tender workspace
let item: any; // tender BOQ item
let live: any; // BOQ item of the live project

const cementLine = { component: 'MATERIAL', materialId: '', description: 'Cement (bags)', unit: 'BAG', coefficient: '3.2', wastagePct: '0.02', rateSource: 'AUTO' };
const lines = () => [
  { ...cementLine, materialId: w.cement.id },
  { component: 'MATERIAL', materialId: sand.id, description: 'M-sand', unit: 'CUM', coefficient: '0.47', rateSource: 'MANUAL', rate: '1250' },
  { component: 'LABOUR', labourNormId: norm.id, description: 'Mason + 2 helpers', unit: 'Cum', coefficient: '1', rateSource: 'AUTO' },
  { component: 'EQUIPMENT', description: 'Mixer hire', unit: 'Cum', coefficient: '1', rateSource: 'MANUAL', rate: '120' },
];
const rateOf = async (id: string) => (await prisma.rateTemplate.findUniqueOrThrow({ where: { id } })).rate.toString();
const boq = async (id: string) => prisma.boqItem.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  w = await setupWorld();
  norm = await w.c.admin.ok.post('/org/r/labourNorms', { code: 'PCC', name: 'PCC laying', outputPerDay: '1.5', unit: 'Cum', masonsPerCrew: 1, helpersPerCrew: 2 });
  sand = await w.c.admin.ok.post('/org/r/materials', { code: `SND-${w.tag}`, name: 'M-sand', category: 'Aggregates', unit: 'CUM' });
  const t = await w.c.est.ok.post('/tenders', { name: 'Rates test', clientName: 'Client', dueDate: '2099-01-01', estimatorId: w.users.est.id });
  W = `/projects/${t.workspaceId}`;
  item = await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '1.02', description: 'PCC 1:4:8 below footings', unit: 'Cum', contractQty: '96', unitRate: '5000' });
  live = await w.c.qs.ok.post(`${w.P}/r/boqItems`, { itemCode: 'RA-1', description: 'PCC 1:4:8', unit: 'Cum', contractQty: '50', unitRate: '4800', costCodeId: w.cc.material.id });
});

describe('rate library', () => {
  it('writes a standard rate analysis once: automatic material / labour rates, manual rates, wastage', async () => {
    expect((await w.c.se.post('/rate-library', { code: 'X', name: 'X', unit: 'Cum', lines: [] })).status).toBe(403);
    // An automatic line needs a material or a labour norm; a material without any rate cannot be automatic.
    expect((await w.c.est.post('/rate-library', { code: 'BAD', name: 'Bad', unit: 'Cum', lines: [{ component: 'OTHER', description: 'x', coefficient: '1', rateSource: 'AUTO' }] })).status).toBe(422);
    expect((await w.c.est.post('/rate-library', { code: 'BAD', name: 'Bad', unit: 'Cum', lines: [{ component: 'MATERIAL', materialId: sand.id, description: 'sand', coefficient: '1', rateSource: 'AUTO' }] })).status).toBe(422);
    pcc = await w.c.est.ok.post('/rate-library', { code: 'pcc-148', name: 'PCC 1:4:8 (40 mm aggregate)', unit: 'Cum', category: 'Concrete', lines: lines() });
    // cement 3.2 × 1.02 × 400 = 1305.60; sand 587.50; labour (1300 + 2 × 1000) ÷ 1.5 = 2200; mixer 120
    expect(pcc).toMatchObject({ code: 'PCC-148', rate: '4213.1', totals: { total: '4213.10', byComponent: { MATERIAL: '1893.10', LABOUR: '2200.00', EQUIPMENT: '120.00' } } });
    expect(pcc.lines[0]).toMatchObject({ rate: '400', amount: '1305.6', currentSource: 'STANDARD', stale: false });
    expect(pcc.lines[2]).toMatchObject({ rate: '2200', currentSource: 'LABOUR_NORM' });
    expect((await w.c.est.post('/rate-library', { code: 'PCC-148', name: 'Dup', unit: 'Cum', lines: [] })).status).toBe(409);
    const list = await w.c.qs.ok.get('/rate-library');
    expect(list.items.map((t: any) => t.code)).toEqual(['PCC-148']);
  });

  it('shows the current rate of materials and labour norms', async () => {
    const r = await w.c.est.ok.get('/rate-library/current-rates');
    expect(r.materials.find((m: any) => m.materialId === w.cement.id)).toMatchObject({ rate: '400.0000', source: 'STANDARD' });
    expect(r.materials.find((m: any) => m.materialId === sand.id)).toMatchObject({ rate: null, source: null });
    expect(r.labour.find((n: any) => n.id === norm.id)).toMatchObject({ rate: '2200.0000' });
  });
});

describe('rate analysis of BOQ items', () => {
  it('applies a library rate to a tender BOQ item; the BOQ rate follows when linked', async () => {
    const r = await w.c.est.ok.post(`${W}/rate-analysis/${item.id}/apply-template`, { templateId: pcc.id, rateFromAnalysis: true });
    expect(r.item).toMatchObject({ analysedRate: '4213.1', unitRate: '4213.1', rateFromAnalysis: true, rateTemplate: { code: 'PCC-148' } });
    expect(r.lines).toHaveLength(4);
    // The unit rate is then not typed over.
    expect((await w.c.est.patch(`${W}/r/boqItems/${item.id}`, { unitRate: '5000' })).status).toBe(422);
  });

  it('edits the analysis of one item without changing the library', async () => {
    const cur = await w.c.est.ok.get(`${W}/rate-analysis/${item.id}`);
    const edited = cur.lines.map((l: any) => ({ component: l.component, materialId: l.materialId, labourNormId: l.labourNormId, description: l.description, unit: l.unit, coefficient: l.coefficient, wastagePct: l.wastagePct, rateSource: l.rateSource, rate: l.rate }));
    edited[3].rate = '150'; // dearer mixer for this site
    const r = await w.c.est.ok.put(`${W}/rate-analysis/${item.id}`, { lines: edited, expectedUpdatedAt: cur.item.updatedAt });
    expect(r.item).toMatchObject({ analysedRate: '4243.1', unitRate: '4243.1' });
    expect(await rateOf(pcc.id)).toBe('4213.1');
    expect((await w.c.est.put(`${W}/rate-analysis/${item.id}`, { lines: edited, expectedUpdatedAt: cur.item.updatedAt })).status).toBe(409);
  });

  it('a live project keeps its contract rate', async () => {
    expect((await w.c.qs.put(`${w.P}/rate-analysis/${live.id}`, { lines: lines(), rateFromAnalysis: true })).status).toBe(422);
    const r = await w.c.qs.ok.put(`${w.P}/rate-analysis/${live.id}`, { lines: lines() });
    expect(r.item).toMatchObject({ analysedRate: '4213.1', unitRate: '4800' });
    expect((await w.c.qs.post(`${w.P}/rate-analysis/refresh`)).status).toBe(422);
  });
});

describe('rates update themselves', () => {
  it('a new standard rate re-prices the library and the linked tender BOQ, not the live project', async () => {
    await w.c.admin.ok.patch(`/org/r/materials/${w.cement.id}`, { standardRate: '420' });
    // cement 3.2 × 1.02 × 420 = 1370.88 (+65.28)
    expect(await rateOf(pcc.id)).toBe('4278.38');
    expect(await boq(item.id)).toMatchObject({ analysedRate: expect.anything() });
    expect((await boq(item.id)).unitRate.toString()).toBe('4308.38');
    expect((await boq(live.id)).analysedRate?.toString()).toBe('4213.1');
    const changes = await w.c.est.ok.get('/rate-library/changes');
    expect(changes[0].summary).toContain(`Standard rate of ${w.cement.code} changed`);
    expect(changes[0].summary).toContain('Library PCC-148 ₹4213.10 → ₹4278.38');
  });

  it('an approved purchase order becomes the current rate', async () => {
    await approvedPo(w, { qty: '100', rate: '395' });
    const r = await w.c.est.ok.get('/rate-library/current-rates');
    expect(r.materials.find((m: any) => m.materialId === w.cement.id)).toMatchObject({ rate: '395.0000', source: 'PO' });
    // 3.2 × 1.02 × 395 = 1289.28
    expect(await rateOf(pcc.id)).toBe('4196.78');
    expect((await boq(item.id)).unitRate.toString()).toBe('4226.78');
  });

  it('new labour day rates re-price labour lines', async () => {
    await w.c.admin.ok.put('/admin/settings', { settings: { masonDayRate: '1400' } });
    // (1400 + 2000) ÷ 1.5 = 2266.6667 → +66.67
    expect(await rateOf(pcc.id)).toBe('4263.45');
    await w.c.admin.ok.put('/admin/settings', { settings: { masonDayRate: '1300' } });
    expect(await rateOf(pcc.id)).toBe('4196.78');
  });

  it('flags lines whose automatic rate is out of date and refreshes them on request', async () => {
    await prisma.rateAnalysisLine.updateMany({ where: { boqItemId: item.id, materialId: w.cement.id }, data: { rate: '380', amount: '1240.32' } });
    const before = await w.c.est.ok.get(`${W}/rate-analysis`);
    expect(before.summary).toMatchObject({ analysed: 1, linked: 1, stale: 1, fromLibrary: 1 });
    const r = await w.c.est.ok.post(`${W}/rate-analysis/refresh`);
    expect(r).toMatchObject({ boqItems: 1, templates: 0 });
    expect((await w.c.est.ok.get(`${W}/rate-analysis`)).summary.stale).toBe(0);
  });

  it('saves an item analysis to the library for other projects', async () => {
    const t = await w.c.est.ok.post(`${W}/rate-analysis/${item.id}/save-to-library`, { code: 'PCC-148-SITE', name: 'PCC 1:4:8 with dearer mixer' });
    expect(t).toMatchObject({ code: 'PCC-148-SITE', unit: 'Cum', rate: '4226.78' });
    expect(t.boqItems.map((b: any) => b.id)).toEqual([item.id]);
  });
});
