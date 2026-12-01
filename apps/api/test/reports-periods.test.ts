/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, approvedPo, day, PASSWORD, setupWorld, type World } from './helpers.js';
import { groupRows, periodOf } from '../src/services/reports.js';

/** Reports for any period (calendar bar) and totals per day, week or month, on screen and in exports. */
let w: World;
beforeAll(async () => {
  w = await setupWorld();
  await approvedPo(w, { qty: '100', rate: '400' });
  await approvedPo(w, { qty: '50', rate: '400' });
});

const binary = (res: any, cb: any) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('periods', () => {
  it('weeks run Monday to Sunday, months are named', () => {
    expect(periodOf('2026-12-02', 'week')).toEqual({ key: '2026-11-30', label: '30/11/2026 – 06/12/2026' }); // Wednesday
    expect(periodOf('2026-11-30', 'week').key).toBe('2026-11-30'); // Monday
    expect(periodOf('2026-12-06', 'week').key).toBe('2026-11-30'); // Sunday
    expect(periodOf('2026-12-02', 'month')).toEqual({ key: '2026-12', label: 'Dec 2026' });
    expect(periodOf('2026-12-02', 'day')).toEqual({ key: '2026-12-02', label: '2026-12-02' });
  });

  it('totals a register per period and leaves void documents out', () => {
    const res = groupRows(
      {
        columns: [{ key: 'd', label: 'Date', type: 'date' }, { key: 'v', label: 'Value', type: 'money' }, { key: 'status', label: 'Status', type: 'status' }],
        rows: [
          { d: '2026-11-02', v: '100.00', status: 'APPROVED' },
          { d: '2026-11-03', v: '50.50', status: 'APPROVED' },
          { d: '2026-11-10', v: '10.00', status: 'APPROVED' },
          { d: '2026-11-10', v: '999.00', status: 'CANCELLED' },
          { d: null, v: '5.00', status: 'APPROVED' },
        ],
      },
      { date: 'd', sum: ['v'], include: (r) => r.status !== 'CANCELLED' },
      'week',
    );
    expect(res.columns.map((c) => c.key)).toEqual(['period', 'entries', 'v']);
    expect(res.rows).toEqual([
      { period: '02/11/2026 – 08/11/2026', entries: 2, v: '150.50' },
      { period: '09/11/2026 – 15/11/2026', entries: 1, v: '10.00' },
    ]);
    expect(res.totals).toMatchObject({ period: 'TOTAL', entries: 3, v: '160.50' });
    expect(res.notes!.join(' ')).toContain('1 row(s) without a date');
  });
});

describe('report catalogue and runs', () => {
  it('every report says how it uses dates', async () => {
    const { reports } = await w.c.admin.ok.get(`${w.P}/reports`);
    const modes = Object.fromEntries(reports.map((r: any) => [r.key, r.dateMode]));
    expect(modes['po-register']).toBe('range');
    expect(modes['budget-vs-actual']).toBe('asOf');
    expect(modes['ap-aging']).toBe('none');
    expect(reports.find((r: any) => r.key === 'po-register').groupable).toBe(true);
    expect(reports.every((r: any) => ['range', 'asOf', 'none'].includes(r.dateMode))).toBe(true);
    expect(reports.filter((r: any) => r.dateMode === 'range').length).toBeGreaterThan(25);
  });

  it('every report runs for a period and, where offered, per day, week and month', async () => {
    const { reports } = await w.c.admin.ok.get(`${w.P}/reports`);
    const problems: string[] = [];
    for (const r of reports) {
      const runs = [`from=${day(-30)}&to=${day(0)}`, ...(r.groupable ? ['day', 'week', 'month'].map((g) => `from=${day(-30)}&to=${day(0)}&groupBy=${g}`) : [])];
      for (const q of runs) {
        const res = await w.c.admin.get(`${w.P}/reports/${r.key}?${q}`);
        if (res.status !== 200) {
          problems.push(`${r.key}?${q}: HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
          continue;
        }
        const numeric = res.body.columns.filter((c: any) => ['money', 'qty', 'pct', 'int'].includes(c.type));
        for (const row of res.body.rows) for (const c of numeric) {
          const v = row[c.key];
          if (v !== null && v !== undefined && v !== '' && !/^-?\d+(\.\d+)?(e-?\d+)?$/i.test(String(v).trim())) problems.push(`${r.key}?${q} ${c.key} = ${JSON.stringify(v)}`);
        }
        if (q.includes('groupBy') && res.body.columns[0].key !== 'period') problems.push(`${r.key}?${q}: first column is ${res.body.columns[0].key}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('a register filtered to a period, and totalled per week, matches its detail', async () => {
    const all = await w.c.admin.ok.get(`${w.P}/reports/po-register?from=${day(0)}&to=${day(0)}`);
    expect(all.period).toMatch(/ to /);
    expect(all.rows.length).toBeGreaterThanOrEqual(2);
    const byWeek = await w.c.admin.ok.get(`${w.P}/reports/po-register?from=${day(0)}&to=${day(0)}&groupBy=week`);
    expect(byWeek.showBy).toBe('Weekly');
    expect(byWeek.rows).toHaveLength(1);
    expect(byWeek.rows[0].entries).toBe(all.rows.length);
    expect(byWeek.totals.netAmount).toBe(all.totals.netAmount);
    const before = await w.c.admin.ok.get(`${w.P}/reports/po-register?to=${day(-400)}`);
    expect(before.rows).toEqual([]);
  });

  it('a position report is as on the chosen date', async () => {
    const now = await w.c.admin.ok.get(`${w.P}/reports/budget-vs-actual`);
    expect(now.period).toBe('As on today');
    const future = await w.c.admin.ok.get(`${w.P}/reports/budget-vs-actual?to=${day(30)}`);
    expect(future.period).toBe('As on today');
    const past = await w.c.admin.ok.get(`${w.P}/reports/budget-vs-actual?to=${day(-400)}`);
    expect(Number(past.totals.openCommitments)).toBe(0);
    expect(Number(now.totals.openCommitments)).toBeGreaterThan(0);
  });

  it('cost by period follows the chosen grouping (month by default)', async () => {
    const m = await w.c.admin.ok.get(`${w.P}/reports/monthly-cost`);
    expect(m.showBy).toBe('Monthly');
    const d = await w.c.admin.ok.get(`${w.P}/reports/monthly-cost?groupBy=day&from=${day(0)}&to=${day(0)}`);
    expect(d.columns[0]).toMatchObject({ key: 'period', type: 'date' });
    expect(d.rows.every((r: any) => r.period === day(0))).toBe(true);
  });

  it('the TDS register takes a period without failing', async () => {
    expect((await w.c.admin.get(`${w.P}/reports/tds-register?from=${day(-30)}&to=${day(0)}`)).status).toBe(200);
  });

  it('refuses a "from" after "to"', async () => {
    expect((await w.c.admin.get(`${w.P}/reports/po-register?from=${day(0)}&to=${day(-1)}`)).status).toBe(422);
  });

  it('exports carry the period and grouping in the file name and header', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.admin.email, password: PASSWORD });
    const r = await agent.get(`/api${w.P}/reports/po-register?format=csv&from=${day(-7)}&to=${day(0)}&groupBy=week`).set('X-Requested-With', 'toprock').buffer(true).parse(binary);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain(`-po-register-by-week-${day(-7)}_to_${day(0)}.csv`);
    const text = (r.body as Buffer).toString('utf8');
    expect(text.split('\n')[0]).toContain('Week (Mon–Sun)');
    const pdf = await agent.get(`/api${w.P}/reports/budget-vs-actual?format=pdf&to=${day(-1)}`).set('X-Requested-With', 'toprock').buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-disposition']).toContain(`-budget-vs-actual-as-on-${day(-1)}.pdf`);
  });
});
