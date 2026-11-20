/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { app, PASSWORD, prisma, setupWorld, type World } from './helpers.js';

let w: World;
let admin: request.Agent;
beforeAll(async () => {
  w = await setupWorld();
  admin = request.agent(app);
  await admin.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.admin.email, password: PASSWORD });
  await w.c.admin.ok.post('/material-presets', { items: [{ code: 'CEM-OPC53', standardRate: '360' }, { code: 'STL-TMT12', standardRate: '62000' }, { code: 'AGG-MSAND' }] });
});

const bin = (r: request.Request) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

describe('material rates from Excel', () => {
  it('reads the downloaded rate list with “Checked rate” filled, previews without saving, then applies', async () => {
    // The rate list download, checked in Excel.
    const dl = await bin(admin.get('/api/material-presets/export').set('X-Requested-With', 'toprock'));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(dl.body as any);
    const ws = wb.getWorksheet('Material rates')!;
    const set = (code: string, v: unknown) => ws.eachRow((row) => row.getCell(3).value === code && (row.getCell(11).value = v as any));
    set('CEM-OPC53', 375); // change
    set('STL-TMT12', 62000); // same
    set('AGG-MSAND', '₹ 1,900'); // blank rate → change
    set('PLB-CPVC20', 105); // not in the list yet → add
    set('AGG-20MM', 'ask supplier'); // not a number
    const file = Buffer.from(await wb.xlsx.writeBuffer());

    const pre = await admin.post('/api/material-rates/upload').set('X-Requested-With', 'toprock').attach('file', file, { filename: 'rates.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(pre.status).toBe(200);
    expect(pre.body.rateColumn).toBe('Checked rate (₹)');
    const by = (c: string) => pre.body.rows.find((r: any) => r.code === c);
    expect(by('CEM-OPC53')).toMatchObject({ status: 'CHANGE', currentRate: '360', newRate: '375' });
    expect(by('STL-TMT12')).toMatchObject({ status: 'SAME' });
    expect(by('AGG-MSAND')).toMatchObject({ status: 'CHANGE', currentRate: null, newRate: '1900' });
    expect(by('PLB-CPVC20')).toMatchObject({ status: 'ADD', name: 'CPVC Pipe 20 mm (3/4")', unit: 'M', currentRate: null, listRate: '110' });
    expect(by('AGG-20MM')).toMatchObject({ status: 'INVALID' });
    expect(pre.body.summary).toMatchObject({ change: 2, same: 1, add: 1, invalid: 1 });
    expect(pre.body.summary.blank).toBeGreaterThan(1000);
    const rate = async (code: string) => (await prisma.material.findFirst({ where: { orgId: w.org.id, code } }))?.standardRate?.toString() ?? null;
    expect(await rate('CEM-OPC53')).toBe('360'); // preview saves nothing

    const items = pre.body.rows.filter((r: any) => ['CHANGE', 'ADD'].includes(r.status)).map((r: any) => ({ code: r.code, rate: r.newRate }));
    expect((await w.c.se.post('/material-rates/upload/apply', { items })).status).toBe(403);
    const out = await w.c.admin.ok.post('/material-rates/upload/apply', { items, addMissing: true });
    expect(out).toMatchObject({ changed: 2, added: 1, skipped: [] });
    expect([await rate('CEM-OPC53'), await rate('AGG-MSAND'), await rate('PLB-CPVC20')]).toEqual(['375', '1900', '105']);
    expect(await prisma.auditEvent.count({ where: { orgId: w.org.id, summary: { startsWith: 'Rates from Excel' } } })).toBe(1);
  });

  it('reads a plain CSV with Code and Rate, and does not add presets unless asked', async () => {
    const csv = `Material,Code,Rate\nCement,CEM-OPC53,380\nUnknown,ZZZ-NONE,10\nCPVC 25,PLB-CPVC25,165\nCement again,cem-opc53,390\n`;
    const pre = await admin.post('/api/material-rates/upload').set('X-Requested-With', 'toprock').attach('file', Buffer.from(csv), { filename: 'r.csv', contentType: 'text/csv' });
    expect(pre.status).toBe(200);
    expect(pre.body.rows.map((r: any) => [r.code, r.status])).toEqual([['CEM-OPC53', 'CHANGE'], ['ZZZ-NONE', 'NOT_FOUND'], ['PLB-CPVC25', 'ADD'], ['CEM-OPC53', 'DUPLICATE']]);
    const out = await w.c.admin.ok.post('/material-rates/upload/apply', { items: [{ code: 'CEM-OPC53', rate: '380' }, { code: 'PLB-CPVC25', rate: '165' }] });
    expect(out).toMatchObject({ changed: 1, added: 0, skipped: ['PLB-CPVC25'] });
    expect(await prisma.material.count({ where: { orgId: w.org.id, code: 'PLB-CPVC25' } })).toBe(0);
  });

  it('explains a file without the needed columns', async () => {
    const pre = await admin.post('/api/material-rates/upload').set('X-Requested-With', 'toprock').attach('file', Buffer.from('Name,Price\nCement,300\n'), { filename: 'x.csv', contentType: 'text/csv' });
    expect(pre.status).toBe(422);
    expect(pre.body.error.message).toMatch(/Code/);
  });
});
