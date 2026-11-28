import type { Tx } from '../lib/prisma.js';
import { toDateOnly } from '../lib/dates.js';
import type { AccessContext } from './access.js';
import { ensurePeriod } from './periods.js';
import { assertProjectSlot } from './plan.js';
import { LIVE_PROJECT_STATUSES } from '@toprock/shared';

const STANDARD_COST_CODES: Array<[string, string, string, string]> = [
  ['01', 'Preliminaries & General', '01-100', 'OVERHEAD'],
  ['02', 'Substructure', '02-100', 'SUBCONTRACT'],
  ['03', 'Superstructure', '03-100', 'MATERIAL'],
  ['04', 'MEP Services', '04-100', 'SUBCONTRACT'],
  ['05', 'Finishes', '05-100', 'MATERIAL'],
];

/**
 * Creates a project with its creator as a member and, for the STANDARD template, the standard
 * WBS / cost codes, zero budget lines and a main store. Used for projects and for tender
 * estimate workspaces (status TENDER).
 */
export async function createProjectRecord(tx: Tx, ctx: AccessContext, data: Record<string, unknown> & { code: string; name: string; projectManagerId?: string | null; startDate?: Date | string | null }, template: 'NONE' | 'STANDARD') {
  if (LIVE_PROJECT_STATUSES.includes(String(data.status ?? 'PLANNING'))) await assertProjectSlot(tx, ctx.orgId);
  const p = await tx.project.create({ data: { ...data, orgId: ctx.orgId, createdById: ctx.user.id } as never });
  await tx.projectMember.create({ data: { projectId: p.id, userId: ctx.user.id, projectRole: 'Creator' } });
  if (data.projectManagerId && data.projectManagerId !== ctx.user.id) await tx.projectMember.create({ data: { projectId: p.id, userId: data.projectManagerId, projectRole: 'Project Manager' } });
  if (template === 'STANDARD') {
    for (const [wbs, name, cc, cat] of STANDARD_COST_CODES) {
      const node = await tx.wbsNode.create({ data: { projectId: p.id, code: wbs, name, level: 1 } });
      const code = await tx.costCode.create({ data: { projectId: p.id, wbsNodeId: node.id, code: cc, name, category: cat } });
      await tx.budgetLine.create({ data: { projectId: p.id, costCodeId: code.id, originalAmount: '0' } });
    }
    await tx.store.create({ data: { projectId: p.id, code: 'MAIN', name: 'Main site store' } });
  }
  await ensurePeriod(tx, p.id, toDateOnly(data.startDate ?? new Date()) as Date);
  return p;
}
