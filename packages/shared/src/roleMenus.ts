import { MODULES } from './modules.js';

/**
 * Sidebar menu of each default role: the modules of that person's daily work, in addition to
 * Today, Approvals, Tasks and Notifications, which everyone gets. 'ALL' shows every module the role may open.
 * This only shapes the menu: permissions still decide what can be opened (a page reached by a link
 * or search still works when the role may view it). Administrators can change each role's menu.
 */
export const MENU_FOR_EVERYONE = ['today', 'approvals', 'tasks', 'notifications'] as const;

export const DEFAULT_ROLE_MENUS: Record<string, readonly string[] | 'ALL'> = {
  SUPER_ADMIN: 'ALL',
  COMPANY_ADMIN: ['dashboard', 'projects', 'team', 'workreports', 'dailypack', 'materials', 'subcontractors', 'reports', 'users', 'audit', 'integrations', 'settings'],
  PROJECT_DIRECTOR: ['dashboard', 'projects', 'team', 'workreports', 'dailypack', 'povalidation', 'tenders', 'estimate', 'progress', 'schedule', 'budget', 'forecast', 'cashflow', 'clientbilling', 'contracts', 'variations', 'risks', 'monthend', 'reports', 'closeout'],
  PROJECT_MANAGER: ['dashboard', 'projects', 'team', 'dailypack', 'manpower', 'diary', 'progress', 'schedule', 'evidence', 'equipment', 'boq', 'measurements', 'verification', 'mr', 'pr', 'po', 'budget', 'forecast', 'contracts', 'variations', 'risks', 'quality', 'safety', 'documents', 'transmittals', 'reports', 'closeout'],
  COST_CONTROL_LEAD: ['dashboard', 'projects', 'team', 'workreports', 'dailypack', 'costcodes', 'boq', 'measurements', 'pr', 'povalidation', 'po', 'expenses', 'budget', 'forecast', 'cashflow', 'payables', 'monthend', 'subbills', 'clientbilling', 'variations', 'risks', 'reports', 'closeout'],
  COST_CONTROLLER: ['dashboard', 'workreports', 'costcodes', 'boq', 'expenses', 'budget', 'forecast', 'cashflow', 'monthend', 'reports'],
  QUANTITY_SURVEYOR: ['dashboard', 'povalidation', 'mr', 'po', 'workreports', 'costcodes', 'boq', 'takeoff', 'measurements', 'verification', 'evidence', 'subbills', 'clientbilling', 'variations', 'reports'],
  ESTIMATOR: ['workreports', 'tenders', 'estimate', 'ratelibrary', 'costcodes', 'boq', 'takeoff', 'materials'],
  ESTIMATION_HEAD: ['dashboard', 'workreports', 'tenders', 'estimate', 'ratelibrary', 'costcodes', 'boq', 'takeoff', 'materials', 'rfq', 'reports'],
  SITE_ENGINEER: ['dashboard', 'manpower', 'diary', 'progress', 'schedule', 'evidence', 'equipment', 'measurements', 'verification', 'mr', 'grn', 'mir', 'issues', 'quality', 'safety', 'documents', 'transmittals'],
  SITE_SUPERVISOR: ['dashboard', 'manpower', 'diary', 'evidence', 'safety'],
  HR_COORDINATOR: ['dashboard', 'manpower', 'diary', 'evidence', 'reports'],
  STOREKEEPER: ['dashboard', 'materials', 'mr', 'grn', 'mir', 'issues', 'inventory', 'evidence'],
  PROCUREMENT_OFFICER: ['dashboard', 'povalidation', 'materials', 'mr', 'pr', 'rfq', 'po', 'grn', 'inventory', 'reports'],
  PROCUREMENT_MANAGER: ['dashboard', 'povalidation', 'materials', 'mr', 'pr', 'rfq', 'po', 'grn', 'inventory', 'reports'],
  SUBCONTRACTOR_MANAGER: ['dashboard', 'subcontractors', 'subbills', 'contracts', 'measurements', 'reports'],
  FINANCE_OFFICER: ['dashboard', 'expenses', 'budget', 'cashflow', 'payables', 'clientbilling', 'monthend', 'reports'],
  BILLING_ENGINEER: ['dashboard', 'workreports', 'measurements', 'subbills', 'clientbilling', 'variations', 'reports'],
  QUALITY_ENGINEER: ['dashboard', 'quality', 'evidence', 'mir', 'documents'],
  SAFETY_OFFICER: ['dashboard', 'safety', 'evidence', 'documents'],
  DOCUMENT_CONTROLLER: ['dashboard', 'documents', 'transmittals', 'contracts'],
  APPROVER: ['dashboard', 'reports'],
  AUDITOR: 'ALL',
  MANAGEMENT_READONLY: ['dashboard', 'projects', 'dailypack', 'tenders', 'budget', 'forecast', 'cashflow', 'reports'],
};

const KEYS = new Set(MODULES.map((m) => m.key));

/** The menu a role shows: its saved menu when an administrator changed it, else its default ('ALL' for custom roles). */
export function roleMenu(role: { code: string; menuModules?: readonly string[] | null; menuCustomised?: boolean | null }): readonly string[] | 'ALL' {
  if (role.menuCustomised) return (role.menuModules ?? []).filter((k) => KEYS.has(k));
  return DEFAULT_ROLE_MENUS[role.code] ?? 'ALL';
}

/** The menu of a user with several roles: every module of any of them, or null (no limit) when one shows everything. */
export function combinedMenu(menus: Array<readonly string[] | 'ALL'>): string[] | null {
  if (!menus.length || menus.some((m) => m === 'ALL')) return null;
  return [...new Set([...MENU_FOR_EVERYONE, ...menus.flat()])];
}
