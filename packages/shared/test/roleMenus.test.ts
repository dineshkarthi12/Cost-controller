import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLES, DEFAULT_ROLE_MENUS, MODULES, combinedMenu, roleMenu } from '../src/index.js';

describe('role menus', () => {
  it('every default role has a menu of real modules', () => {
    const keys = new Set(MODULES.map((m) => m.key));
    for (const r of DEFAULT_ROLES) {
      const menu = DEFAULT_ROLE_MENUS[r.code];
      expect(menu, r.code).toBeDefined();
      if (menu !== 'ALL') for (const k of menu) expect(keys.has(k), `${r.code}: ${k}`).toBe(true);
    }
  });
  it('a customised menu wins over the default; custom roles show everything', () => {
    expect(roleMenu({ code: 'ESTIMATOR' })).toContain('tenders');
    expect(roleMenu({ code: 'ESTIMATOR', menuCustomised: true, menuModules: ['boq', 'nope'] })).toEqual(['boq']);
    expect(roleMenu({ code: 'MY_ROLE' })).toBe('ALL');
  });
  it('several roles add up; one unlimited role lifts the limit', () => {
    const m = combinedMenu([['boq'], ['budget']])!;
    expect(m).toEqual(expect.arrayContaining(['approvals', 'tasks', 'notifications', 'boq', 'budget']));
    expect(combinedMenu([['boq'], 'ALL'])).toBeNull();
    expect(combinedMenu([])).toBeNull();
  });
});
