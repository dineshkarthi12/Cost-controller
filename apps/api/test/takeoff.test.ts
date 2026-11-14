/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, PASSWORD, prisma, setupWorld, type World } from './helpers.js';

let w: World;
let ws: string; // tender estimate workspace
let W: string;
let wall: any;
let floor: any;

beforeAll(async () => {
  w = await setupWorld();
  const t = await w.c.est.ok.post('/tenders', { name: 'Takeoff test block', clientName: 'Client', dueDate: '2099-01-01', estimatorId: w.users.est.id });
  ws = t.workspaceId;
  W = `/projects/${ws}`;
  wall = await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '3.01', description: 'Brick masonry 230 mm in CM 1:6', unit: 'Cum', contractQty: '40', unitRate: '6200' });
  floor = await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '10.02', description: 'Vitrified tile flooring', unit: 'Sqm', contractQty: '0', unitRate: '1250' });
});

const line = (extra: Record<string, unknown>) => ({ isDeduction: false, ...extra });

describe('measurement sheet', () => {
  it('saves Nos × L × B × D lines and deductions, and totals them into the BOQ item', async () => {
    const r = await w.c.est.ok.put(`${W}/takeoff/${wall.id}`, {
      lines: [
        line({ location: 'Ground floor', description: 'Grid A, 1–5', drawingRef: 'A-101', nos: '1', length: '18.5', width: '0.23', depth: '3.0' }),
        line({ location: 'Ground floor', description: 'Grid B, 1–5', nos: '2', length: '12', width: '0.23', depth: '3' }),
        line({ description: 'Door D1', nos: '3', length: '1.0', width: '0.23', depth: '2.1', isDeduction: true }),
        line({}), // blank row from the grid is ignored
      ],
    });
    // 12.765 + 16.56 − 1.449 = 27.876
    expect(r.totals).toEqual({ gross: '29.325', deductions: '1.449', net: '27.876' });
    expect(r.lines).toHaveLength(3);
    expect(r.lines.map((l: any) => l.lineNo)).toEqual([1, 2, 3]);
    expect(r.lines[2]).toMatchObject({ isDeduction: true, formula: 'Deduct Nos 3 × L 1 × W 0.23 × D 2.1' });
    expect(r.item).toMatchObject({ takeoffQty: '27.876', estimatedQty: '27.876', contractQty: '40', lineCount: 3, difference: '-12.124', differencePct: '-0.3031' });
  });

  it('refuses a line without dimensions, negative dimensions and deductions larger than the gross', async () => {
    expect((await w.c.est.put(`${W}/takeoff/${floor.id}`, { lines: [line({ description: 'Hall' })] })).status).toBe(422);
    expect((await w.c.est.put(`${W}/takeoff/${floor.id}`, { lines: [line({ length: '-4', width: '3' })] })).status).toBe(422);
    expect((await w.c.est.put(`${W}/takeoff/${floor.id}`, { lines: [line({ length: '4', width: '3' }), line({ length: '5', width: '3', isDeduction: true })] })).status).toBe(422);
    expect((await prisma.quantityTakeoff.count({ where: { boqItemId: floor.id } }))).toBe(0); // nothing half-saved
  });

  it('editing the sheet keeps line numbers, removes left-out lines and recomputes', async () => {
    const before = await w.c.est.ok.get(`${W}/takeoff/${wall.id}`);
    const [a, , door] = before.lines;
    const r = await w.c.est.ok.put(`${W}/takeoff/${wall.id}`, { expectedUpdatedAt: before.item.updatedAt, lines: [{ ...a, length: '20' }, door] });
    expect(r.lines.map((l: any) => l.number)).toEqual([a.number, door.number]);
    expect(r.item.takeoffQty).toBe('12.351'); // 13.8 − 1.449
    // A stale save is refused.
    expect((await w.c.est.put(`${W}/takeoff/${wall.id}`, { expectedUpdatedAt: before.item.updatedAt, lines: [] })).status).toBe(409);
  });

  it('linked items take their contract quantity from the take-off; manual edits are then refused', async () => {
    await w.c.est.ok.put(`${W}/takeoff/${floor.id}`, { qtyFromTakeoff: true, lines: [line({ location: 'Hall', length: '6.5', width: '4.2' }), line({ location: 'Bed 1', length: '3.6', width: '3.3' })] });
    let f = await w.c.est.ok.get(`${W}/r/boqItems/${floor.id}`);
    expect(f).toMatchObject({ qtyFromTakeoff: true, takeoffQty: '39.18', contractQty: '39.18', estimatedQty: '39.18' });
    expect((await w.c.est.patch(`${W}/r/boqItems/${floor.id}`, { contractQty: '45' })).status).toBe(422);
    expect((await w.c.est.patch(`${W}/r/boqItems/${floor.id}`, { unitRate: '1300' })).status).toBe(200); // other fields are fine
    // Bulk link: the wall now follows too.
    await w.c.est.ok.post(`${W}/takeoff/link`, { boqItemIds: [wall.id], qtyFromTakeoff: true });
    expect((await prisma.boqItem.findUniqueOrThrow({ where: { id: wall.id } })).contractQty.toString()).toBe('12.351');
    // Unlinked: the contract quantity stays where it was and can be edited.
    await w.c.est.ok.post(`${W}/takeoff/link`, { boqItemIds: [floor.id], qtyFromTakeoff: false });
    f = await w.c.est.ok.patch(`${W}/r/boqItems/${floor.id}`, { contractQty: '45' });
    expect(f.contractQty).toBe('45');
  });

  it('single take-off records (the old form) also update the total, also when deleted', async () => {
    const rec = await w.c.est.ok.post(`${W}/r/takeoffs`, { boqItemId: wall.id, date: '2026-11-14', location: 'First floor', nos: '1', length: '10', width: '0.23', depth: '3' });
    expect(rec.lineNo).toBe(3);
    expect((await prisma.boqItem.findUniqueOrThrow({ where: { id: wall.id } })).takeoffQty?.toString()).toBe('19.251');
    expect((await w.c.est.del(`${W}/r/takeoffs/${rec.id}`)).status).toBe(200);
    expect((await prisma.boqItem.findUniqueOrThrow({ where: { id: wall.id } })).takeoffQty?.toString()).toBe('12.351');
  });

  it('list and summary for the sheet screen', async () => {
    const l = await w.c.est.ok.get(`${W}/takeoff`);
    expect(l.items.map((i: any) => i.itemCode)).toEqual(['3.01', '10.02']); // natural order
    expect(l.summary).toMatchObject({ items: 2, measured: 2, linked: 1, lines: 4 });
    expect(l).toMatchObject({ linkAllowed: true, canManage: true });
  });

  it('a live project cannot link contract quantities to the take-off', async () => {
    const item = await w.c.qs.ok.post(`${w.P}/r/boqItems`, { itemCode: 'TK-1', description: 'Plaster', unit: 'Sqm', contractQty: '100', unitRate: '300', costCodeId: w.cc.material.id });
    expect((await w.c.qs.post(`${w.P}/takeoff/link`, { boqItemIds: [item.id], qtyFromTakeoff: true })).status).toBe(422);
    const r = await w.c.qs.ok.put(`${w.P}/takeoff/${item.id}`, { lines: [line({ length: '10', width: '9.5' })] });
    expect(r.item).toMatchObject({ takeoffQty: '95', estimatedQty: '95', contractQty: '100', difference: '-5.000' });
    expect((await w.c.se.put(`${w.P}/takeoff/${item.id}`, { lines: [] })).status).toBe(403); // site engineer views only
  });

  it('exports the measurement sheet and the abstract to Excel', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.est.email, password: PASSWORD });
    const r = await agent.get(`/api${W}/takeoff/export.xlsx`).set('X-Requested-With', 'toprock').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as any);
    const ms = wb.getWorksheet('Measurement sheet')!;
    const texts: string[] = [];
    ms.eachRow((row) => texts.push(row.values ? (row.values as unknown[]).filter((v) => v !== null && v !== undefined).join('|') : ''));
    expect(texts.some((t) => t.startsWith('3.01|Brick masonry'))).toBe(true);
    expect(texts).toContain('|Total 3.01 (gross 13.800 − deductions 1.449)||||||12.351|Cum');
    expect(texts).toContain('2|Door D1||3|1|0.23|2.1|-1.449|Cum|Deduction');
    const ab = wb.getWorksheet('Abstract')!;
    expect(ab.getRow(2).values).toEqual([undefined, '3.01', 'Brick masonry 230 mm in CM 1:6', 'Cum', 12.351, 12.351, 0, 0, 2]);
  });
});
