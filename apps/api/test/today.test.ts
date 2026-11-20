/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { approvedPo, day, prisma, setupWorld, type World } from './helpers.js';
import { postStock } from '../src/services/stock.js';
import { localNow } from '../src/services/reportReminders.js';

let w: World;
let po: any;
let mr: any;
let draft: any;
const section = (t: any, key: string) => t.sections.find((s: any) => s.key === key);

beforeAll(async () => {
  w = await setupWorld();
  po = await approvedPo(w, { qty: '100', rate: '380' });
  const org = await prisma.organisation.findUniqueOrThrow({ where: { id: w.org.id } });
  const today = localNow(org.timezone).date;
  await prisma.purchaseOrder.update({ where: { id: po.id }, data: { deliveryDate: new Date(`${today}T00:00:00Z`) } });
  // An MR waiting for the project manager, and a draft MR the site engineer has not submitted.
  mr = await w.c.se.ok.post(`${w.P}/r/mrs`, { department: 'Site', requiredBy: day(7), priority: 'HIGH', costCodeId: w.cc.material.id, justification: 'Slab', lines: [{ materialId: w.cement.id, qty: '50', unit: 'BAG' }] });
  await w.c.se.ok.post(`${w.P}/r/mrs/${mr.id}/submit`);
  draft = await w.c.se.ok.post(`${w.P}/r/mrs`, { department: 'Site', requiredBy: day(7), priority: 'LOW', costCodeId: w.cc.material.id, justification: 'Plaster', lines: [{ materialId: w.cement.id, qty: '20', unit: 'BAG' }] });
  await w.c.pm.ok.post(`${w.P}/r/tasks`, { title: 'Send cube test results', ownerId: w.users.se.id, dueDate: day(-1), status: 'ASSIGNED' });
  // Cement below its reorder level in the main store.
  await prisma.material.update({ where: { id: w.cement.id }, data: { reorderLevel: '100' } });
  await prisma.$transaction((tx) => postStock(tx as any, { projectId: w.project.id, storeId: w.store.id, materialId: w.cement.id, date: new Date(), type: 'OPENING', qty: '40', unitCost: '380', refType: 'TEST', refId: 'x', reason: 'test', createdById: w.users.proc.id } as any));
});

describe('Today page', () => {
  it('approver: the MR waiting for approval, with a link and the project', async () => {
    const t = await w.c.pm.ok.get('/today');
    const a = section(t, 'approvals');
    expect(a.total).toBeGreaterThanOrEqual(1);
    expect(a.items.find((i: any) => i.title.startsWith('MR'))).toMatchObject({ projectId: w.project.id, projectCode: w.project.code, link: expect.stringContaining(mr.id) });
  });

  it('site engineer: today’s missing reports (on working days), own draft and overdue task', async () => {
    const t = await w.c.se.ok.get('/today');
    const reports = section(t, 'reports');
    const org = await prisma.organisation.findUniqueOrThrow({ where: { id: w.org.id } });
    const weekday = localNow(org.timezone).weekday;
    if (w.project.workWeek?.[weekday] !== '0' && reports) {
      expect(reports.items.map((i: any) => i.link)).toEqual(expect.arrayContaining(['/site-diary/new', '/manpower/new']));
      // Entering the diary takes it off the list.
      await w.c.se.ok.post(`${w.P}/r/siteDiaries`, { date: t.date, shift: 'DAY', activitiesPerformed: 'Slab shuttering' });
      const after = section(await w.c.se.ok.get('/today'), 'reports');
      expect(after.items.map((i: any) => i.link)).not.toContain('/site-diary/new');
    }
    expect(section(t, 'drafts').items.find((i: any) => i.title.startsWith(draft.number))).toMatchObject({ detail: 'Draft', link: expect.stringContaining(draft.id) });
    expect(section(t, 'tasks').items[0]).toMatchObject({ title: expect.stringContaining('Send cube test results'), overdue: true });
    expect(section(t, 'deliveries')).toBeUndefined(); // the default site engineer role does not record GRNs
  });

  it('storekeeper: delivery due today opens a GRN for that PO; low stock listed', async () => {
    const t = await w.c.proc.ok.get('/today');
    expect(section(t, 'deliveries').items.find((i: any) => i.id === po.id)).toMatchObject({ link: `/procurement/grn/new?poId=${po.id}`, overdue: false, detail: 'Due today' });
    expect(section(t, 'lowStock').items[0]).toMatchObject({ title: expect.stringContaining('Cement'), detail: expect.stringMatching(/^40 BAG in store, reorder at 100/) });
  });

  it('read-only auditor: no site report, delivery or stock sections', async () => {
    const t = await w.c.auditor.ok.get('/today');
    expect(t.sections.map((s: any) => s.key)).toEqual(expect.not.arrayContaining(['reports', 'deliveries', 'lowStock', 'verify']));
    expect(typeof t.open).toBe('number');
  });
});

describe('Today in the menu of an organisation set up earlier', () => {
  it('is shown even when the organisation saved its visible modules before the page existed', async () => {
    const org = await prisma.organisation.findUniqueOrThrow({ where: { id: w.org.id } });
    const s = org.settings as any;
    await prisma.organisation.update({ where: { id: org.id }, data: { settings: { ...s, visibleModules: (s.visibleModules ?? []).filter((k: string) => k !== 'today'), modulesOffered: ['workreports', 'dailypack', 'tenders', 'ratelibrary', 'estimate', 'povalidation'] } } });
    for (const who of ['admin', 'se', 'proc'] as const) {
      const me = await w.c[who].ok.get('/auth/me');
      expect(me.visibleModules).toContain('today');
      if (me.menuModules) expect(me.menuModules).toContain('today');
    }
  });
});
