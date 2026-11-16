/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma, setupWorld, type World } from './helpers.js';

let w: World;
beforeAll(async () => {
  w = await setupWorld();
});
const menu = async (who: keyof World['c']) => (await w.c[who].ok.get(`/auth/me?projectId=${w.project.id}`)).menuModules as string[] | null;

describe('sidebar menu by role', () => {
  it('each role sees its own work; Approvals, Tasks and Notifications for everyone', async () => {
    const cc = (await menu('cc'))!;
    expect(cc).toEqual(expect.arrayContaining(['budget', 'forecast', 'cashflow', 'monthend', 'approvals', 'tasks', 'notifications']));
    expect(cc).not.toContain('manpower');
    const se = (await menu('se'))!;
    expect(se).toEqual(expect.arrayContaining(['manpower', 'diary', 'progress', 'mr', 'evidence']));
    expect(se).not.toContain('budget');
    const est = (await menu('est'))!;
    expect(est).toEqual(expect.arrayContaining(['tenders', 'estimate', 'ratelibrary', 'boq', 'takeoff']));
    expect(est).not.toContain('po');
    expect(await menu('admin')).toBeNull(); // Super Admin: everything
    expect(await menu('auditor')).toBeNull();
  });

  it('a person with two roles sees both menus (proc = procurement officer + storekeeper)', async () => {
    const m = (await menu('proc'))!;
    expect(m).toEqual(expect.arrayContaining(['pr', 'rfq', 'po', 'issues', 'inventory']));
  });

  it('a project role adds its menu on that project', async () => {
    await w.c.admin.ok.post(`${w.P}/members`, { userId: w.users.se.id, roleCodes: ['QUANTITY_SURVEYOR'] });
    expect(await menu('se')).toEqual(expect.arrayContaining(['manpower', 'takeoff', 'clientbilling']));
  });

  it('administrators change a role menu and put it back', async () => {
    const roles = await w.c.admin.ok.get('/admin/roles');
    const qs = roles.roles.find((r: any) => r.code === 'QUANTITY_SURVEYOR');
    expect(qs).toMatchObject({ menuCustomised: false });
    expect(qs.menu).toContain('takeoff');
    expect((await w.c.pm.put(`/admin/roles/${qs.id}/menu`, { modules: ['boq'] })).status).toBe(403);
    expect((await w.c.admin.put(`/admin/roles/${qs.id}/menu`, { modules: ['boq', 'nope'] })).status).toBe(422);
    const r = await w.c.admin.ok.put(`/admin/roles/${qs.id}/menu`, { modules: ['boq', 'measurements'] });
    expect(r).toMatchObject({ menuCustomised: true, menu: ['boq', 'measurements'] });
    const m = (await menu('qs'))!;
    expect(m).toEqual(expect.arrayContaining(['boq', 'measurements', 'approvals']));
    expect(m).not.toContain('takeoff');
    await w.c.admin.ok.put(`/admin/roles/${qs.id}/menu`, { modules: null });
    expect(await menu('qs')).toContain('takeoff');
    expect(await prisma.auditEvent.count({ where: { orgId: w.org.id, action: 'ROLE_MENU_UPDATED' } })).toBe(2);
  });

  it('a custom role shows every module it may open', async () => {
    const r = await w.c.admin.ok.post('/admin/roles', { code: 'SITE_ACCOUNTANT', name: 'Site accountant', permissions: ['expense.view', 'expense.manage'] });
    const roles = await w.c.admin.ok.get('/admin/roles');
    expect(roles.roles.find((x: any) => x.id === r.id).menu).toBe('ALL');
  });
});
