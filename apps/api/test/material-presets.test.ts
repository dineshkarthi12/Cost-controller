/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { MATERIAL_PRESETS, MATERIAL_TRADES } from '@toprock/shared';
import { app, PASSWORD, prisma, setupWorld, type World } from './helpers.js';
import { DEFAULT_UOMS } from '../src/services/bootstrap.js';

let w: World;
beforeAll(async () => {
  w = await setupWorld();
});

describe('material preset list', () => {
  it('only uses units every organisation starts with, and codes are unique', () => {
    const units = new Set(DEFAULT_UOMS.map(([c]) => c));
    expect(MATERIAL_PRESETS.filter((m) => !units.has(m.unit))).toEqual([]);
    expect(new Set(MATERIAL_PRESETS.map((m) => m.code)).size).toBe(MATERIAL_PRESETS.length);
    expect(new Set(MATERIAL_PRESETS.map((m) => m.name.toLowerCase())).size).toBe(MATERIAL_PRESETS.length);
  });

  it('gives every preset an indicative rate and a trade, covering civil, paint, electrical, plumbing and interior', () => {
    expect(MATERIAL_PRESETS.filter((m) => !(m.rate > 0) || !Number.isFinite(m.rate))).toEqual([]);
    expect(MATERIAL_PRESETS.filter((m) => !MATERIAL_TRADES.includes(m.trade))).toEqual([]);
    for (const t of ['Civil', 'Paint', 'Electrical', 'Plumbing', 'Interior Fit-out']) expect(MATERIAL_PRESETS.filter((m) => m.trade === t).length).toBeGreaterThan(50);
    expect(MATERIAL_PRESETS.length).toBeGreaterThan(1400);
    expect(MATERIAL_PRESETS.find((m) => m.code === 'CEM-OPC53')).toMatchObject({ unit: 'BAG', rate: 360, trade: 'Civil' });
  });

  it('lists presets and marks the ones already added by name', async () => {
    await w.c.admin.ok.post('/org/r/materials', { code: `MY-${w.tag}`, name: 'cement opc 53 grade', category: 'Cement', unit: 'BAG' });
    const rows = await w.c.se.ok.get('/material-presets');
    expect(rows).toHaveLength(MATERIAL_PRESETS.length);
    expect(rows.find((r: any) => r.code === 'CEM-OPC53')).toMatchObject({ exists: true, currentRate: null, rate: 360 });
    expect(rows.find((r: any) => r.code === 'STL-TMT12')).toMatchObject({ exists: false, currentRate: null });
  });

  it('adds the chosen presets with an optional rate, skips ones already there, and audits', async () => {
    const r = await w.c.admin.ok.post('/material-presets', { items: [{ code: 'STL-TMT12', standardRate: '62000' }, { code: 'AGG-MSAND' }, { code: 'CEM-OPC53' }] });
    expect(r.created).toEqual(['STL-TMT12', 'AGG-MSAND']);
    expect(r.skipped).toEqual([{ code: 'CEM-OPC53', reason: 'Already in the material list' }]);
    const steel = await prisma.material.findUniqueOrThrow({ where: { orgId_code: { orgId: w.org.id, code: 'STL-TMT12' } } });
    expect({ name: steel.name, category: steel.category, unit: steel.unit, rate: steel.standardRate?.toString() }).toEqual({ name: 'TMT Bar Fe500D 12 mm', category: 'Steel', unit: 'MT', rate: '62000' });
    const sand = await prisma.material.findUniqueOrThrow({ where: { orgId_code: { orgId: w.org.id, code: 'AGG-MSAND' } } });
    expect(sand.standardRate).toBeNull();
    expect(await prisma.auditEvent.count({ where: { orgId: w.org.id, entityType: 'material', summary: { contains: 'preset list' } } })).toBe(1);

    const again = await w.c.admin.ok.post('/material-presets', { items: [{ code: 'STL-TMT12' }] });
    expect(again.created).toEqual([]);
  });

  it('adds the whole list at once ("Select all"), skipping only the ones already there', async () => {
    const before = await prisma.material.count({ where: { orgId: w.org.id } });
    const r = await w.c.admin.ok.post('/material-presets', { items: MATERIAL_PRESETS.map((m) => ({ code: m.code })) });
    expect(r.created.length + r.skipped.length).toBe(MATERIAL_PRESETS.length);
    expect(r.skipped.map((s: any) => s.code).sort()).toEqual(['AGG-MSAND', 'CEM-OPC53', 'STL-TMT12']);
    expect(await prisma.material.count({ where: { orgId: w.org.id } })).toBe(before + r.created.length);
    const rows = await w.c.admin.ok.get('/material-presets');
    expect(rows.every((x: any) => x.exists)).toBe(true);
  });

  it('fills blank standard rates from the preset rates, keeping rates already entered and units that differ', async () => {
    await w.c.admin.ok.post('/org/r/materials', { code: `KG-${w.tag}`, name: 'Ready-Mix Concrete M40', category: 'Concrete', unit: 'KG' });
    expect((await w.c.se.post('/material-presets/fill-rates', {})).status).toBe(403);
    const r = await w.c.admin.ok.post('/material-presets/fill-rates', {});
    expect(r.updated).toBeGreaterThan(1000);
    const get = (code: string) => prisma.material.findUniqueOrThrow({ where: { orgId_code: { orgId: w.org.id, code } } });
    expect((await get('STL-TMT12')).standardRate?.toString()).toBe('62000'); // typed rate kept
    expect((await get('AGG-MSAND')).standardRate?.toString()).toBe('1850');
    expect((await get(`MY-${w.tag}`)).standardRate?.toString()).toBe('360'); // matched by name
    expect((await get(`KG-${w.tag}`)).standardRate).toBeNull(); // same name, other unit: not comparable
    expect(await prisma.auditEvent.count({ where: { orgId: w.org.id, entityType: 'material', summary: { contains: 'indicative rates' } } })).toBe(1);
    expect((await w.c.admin.ok.post('/material-presets/fill-rates', {})).updated).toBe(0);

    const rates = await w.c.se.ok.get('/material-rates');
    expect(rates.find((m: any) => m.code === 'STL-TMT12')).toMatchObject({ standardRate: '62000', presetRate: '62000' });
    expect(rates.find((m: any) => m.code === `KG-${w.tag}`).presetRate).toBeNull();
  });

  it('downloads the whole list with indicative and own rates as Excel', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.se.email, password: PASSWORD });
    const r = await agent.get('/api/material-presets/export').set('X-Requested-With', 'toprock').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as any);
    const ws = wb.getWorksheet('Material rates')!;
    expect(ws.getRow(5).getCell(7).value).toBe('Indicative rate (₹)');
    expect(ws.rowCount).toBe(5 + MATERIAL_PRESETS.length);
    const steel = ws.getRows(6, MATERIAL_PRESETS.length)!.find((row) => row.getCell(3).value === 'STL-TMT12')!;
    expect([steel.getCell(1).value, steel.getCell(6).value, steel.getCell(7).value, steel.getCell(8).value, steel.getCell(9).value, steel.getCell(10).value]).toEqual(['Civil', 'MT', 62000, 'Yes', 62000, 0]);
  });

  it('refuses codes that are not presets, bad rates, and users without material.manage', async () => {
    expect((await w.c.admin.post('/material-presets', { items: [{ code: 'NOT-A-PRESET' }] })).status).toBe(422);
    expect((await w.c.admin.post('/material-presets', { items: [{ code: 'AGG-20MM', standardRate: 'abc' }] })).status).toBe(422);
    expect((await w.c.admin.post('/material-presets', { items: [] })).status).toBe(422);
    expect((await w.c.se.post('/material-presets', { items: [{ code: 'AGG-20MM' }] })).status).toBe(403);
  });
});
