/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { approvedPo, setupWorld, type World } from './helpers.js';

let w: World;
beforeAll(async () => {
  w = await setupWorld();
  // Even as a member of a live project, the estimator sees only estimation data.
  await w.c.admin.ok.post(`${w.P}/members`, { userId: w.users.est.id });
});

describe('Estimator role: tenders, BOQ, rate analysis and estimates only', () => {
  it('has the estimation permissions and none of site, procurement or finance', async () => {
    const me = await w.c.est.ok.get(`/auth/me?projectId=${w.project.id}`);
    expect(me.permissions).toEqual(expect.arrayContaining(['tender.manage', 'boq.manage', 'costcode.view', 'material.view', 'workreport.submit']));
    for (const p of ['project.view', 'budget.view', 'expense.view', 'manpower.view', 'procurement.view', 'stock.view', 'measurement.view', 'payable.view', 'clientbill.view', 'report.view']) expect(me.permissions).not.toContain(p);
  });

  it('cannot open project cost data, site or finance records', async () => {
    for (const path of ['/projects', `${w.P}`, `${w.P}/dashboard`, `${w.P}/budget`, `${w.P}/forecast`, `${w.P}/r/expenses`, `${w.P}/r/manpowerReports`, `${w.P}/r/purchaseOrders`, `${w.P}/r/measurements`, `${w.P}/r/supplierInvoices`, `${w.P}/reports`]) {
      expect([path, (await w.c.est.get(path)).status]).toEqual([path, 403]);
    }
    expect(await w.c.est.ok.get('/portfolio')).toEqual([]);
  });

  it('works on tenders, BOQ, take-off, rate analysis, estimates and the rate library', async () => {
    for (const path of ['/tenders', '/rate-library', '/rate-library/current-rates', `${w.P}/r/boqItems`, `${w.P}/takeoff`, `${w.P}/rate-analysis`, `${w.P}/estimate`, `${w.P}/r/costCodes`, '/org/r/materials', '/work-reports/me']) {
      expect([path, (await w.c.est.get(path)).status]).toEqual([path, 200]);
    }
    const t = await w.c.est.ok.post('/tenders', { name: 'Est role check', clientName: 'X', dueDate: '2099-01-01' });
    expect((await w.c.est.post(`/projects/${t.workspaceId}/r/boqItems`, { itemCode: '1', description: 'x', unit: 'Nos', contractQty: '1', unitRate: '10' })).status).toBe(201);
    // Masters are read-only for the estimator.
    expect((await w.c.est.post('/org/r/materials', { code: 'X1', name: 'X', category: 'X', unit: 'NOS' })).status).toBe(403);
  });

  it('global search shows only what the role may open (no POs, projects or parties for the estimator)', async () => {
    const po = await approvedPo(w, { qty: '10', rate: '400' });
    const forCc = await w.c.cc.ok.get(`/search?q=${po.number}`);
    expect(forCc.map((x: any) => x.label)).toEqual(expect.arrayContaining([expect.stringContaining(po.number)]));
    expect(await w.c.est.ok.get(`/search?q=${po.number}`)).toEqual([]);
    expect((await w.c.est.ok.get(`/search?q=${w.project.code}`)).filter((x: any) => x.type === 'Project')).toEqual([]);
  });
});
