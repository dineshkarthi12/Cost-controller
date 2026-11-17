import { ALL_PERMISSIONS, DEFAULT_DOC_TYPES, DEFAULT_ROLES, permissionLabel } from '@toprock/shared';
import { ensureStandardNorms } from './standardNorms.js';
import type { Db } from '../lib/prisma.js';
import { orgSettingsSchema } from './settings.js';

const L = (n: number) => String(n * 100_000); // lakh
const CR = (n: number) => String(n * 10_000_000); // crore

interface StepSpec {
  name: string;
  role: string;
  min?: string;
  max?: string;
  sla?: number;
  esc?: string;
  required?: number;
}

/** Name of the QS validation step of the PO workflow. */
export const QS_VALIDATION_STEP = 'QS validation';

/** The PO chain before the QS validation step was introduced; organisations still on it are moved to the new default. */
const PREVIOUS_PO_WORKFLOW: StepSpec[] = [
  { name: 'Project manager approval', role: 'PROJECT_MANAGER', min: undefined },
  { name: 'Cost control review', role: 'COST_CONTROL_LEAD', min: String(10 * 100_000) },
  { name: 'Project director approval', role: 'PROJECT_DIRECTOR', min: String(10_000_000) },
];

/** Default approval chains (configurable in Settings → Workflows). */
export const DEFAULT_WORKFLOWS: Record<string, StepSpec[]> = {
  ESTIMATE: [
    { name: 'Estimation head review', role: 'ESTIMATION_HEAD', sla: 24, esc: 'PROJECT_DIRECTOR' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR', sla: 48 },
  ],
  MPR: [{ name: 'Site engineer verification', role: 'SITE_ENGINEER', sla: 24, esc: 'PROJECT_MANAGER' }],
  DPR: [{ name: 'Project manager review', role: 'PROJECT_MANAGER', sla: 24 }],
  MR: [{ name: 'Project manager approval', role: 'PROJECT_MANAGER', sla: 24, esc: 'PROJECT_DIRECTOR' }],
  PR: [
    { name: 'Project manager approval', role: 'PROJECT_MANAGER', sla: 24 },
    { name: 'Cost control budget check', role: 'COST_CONTROL_LEAD', min: L(5), sla: 24 },
  ],
  // Raised by procurement → procurement manager → QS validates each line against the approved MR / PR → management.
  PO: [
    { name: 'Procurement manager approval', role: 'PROCUREMENT_MANAGER', sla: 24, esc: 'PROJECT_DIRECTOR' },
    { name: QS_VALIDATION_STEP, role: 'QUANTITY_SURVEYOR', sla: 24, esc: 'COST_CONTROL_LEAD' },
    { name: 'Management approval', role: 'PROJECT_DIRECTOR', sla: 48 },
  ],
  PO_AMENDMENT: [
    { name: 'Project manager approval', role: 'PROJECT_MANAGER' },
    { name: 'Cost control review', role: 'COST_CONTROL_LEAD' },
  ],
  GRN: [{ name: 'Site engineer verification', role: 'SITE_ENGINEER', sla: 24 }],
  MIR: [{ name: 'Quality engineer approval', role: 'QUALITY_ENGINEER', sla: 24 }],
  MATERIAL_ISSUE: [{ name: 'Site engineer approval', role: 'SITE_ENGINEER', sla: 24 }],
  EXPENSE: [
    { name: 'Project manager approval', role: 'PROJECT_MANAGER' },
    { name: 'Cost control approval', role: 'COST_CONTROL_LEAD', min: '50000' },
  ],
  SUPPLIER_INVOICE: [
    { name: 'Cost control verification', role: 'COST_CONTROL_LEAD' },
    { name: 'Finance approval', role: 'FINANCE_OFFICER' },
  ],
  PAYMENT: [
    { name: 'Finance approval', role: 'FINANCE_OFFICER' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR', min: L(25) },
  ],
  BUDGET_REVISION: [
    { name: 'Project manager review', role: 'PROJECT_MANAGER' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR' },
  ],
  VARIATION: [
    { name: 'Project manager approval', role: 'PROJECT_MANAGER' },
    { name: 'Cost control review', role: 'COST_CONTROL_LEAD' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR', min: L(50) },
  ],
  SUBCONTRACT: [
    { name: 'Project manager approval', role: 'PROJECT_MANAGER' },
    { name: 'Cost control review', role: 'COST_CONTROL_LEAD' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR', min: CR(1) },
  ],
  CONTRACTOR_BILL: [
    { name: 'Project manager verification', role: 'PROJECT_MANAGER', sla: 48 },
    { name: 'Cost control certification', role: 'COST_CONTROL_LEAD', sla: 48, esc: 'PROJECT_DIRECTOR' },
  ],
  CLIENT_BILL: [
    { name: 'Project manager review', role: 'PROJECT_MANAGER' },
    { name: 'Cost control approval', role: 'COST_CONTROL_LEAD' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR', min: CR(5) },
  ],
  MB: [{ name: 'Certification', role: 'PROJECT_MANAGER', sla: 48 }],
  JMR: [{ name: 'Certification', role: 'PROJECT_MANAGER', sla: 48 }],
  EQUIPMENT_LOG: [{ name: 'Site engineer approval', role: 'SITE_ENGINEER' }],
  DOCUMENT_REVISION: [{ name: 'Document approval', role: 'PROJECT_MANAGER' }],
  PERIOD_CLOSE: [{ name: 'Reviewer sign-off & lock', role: 'PROJECT_DIRECTOR', sla: 72 }],
  CLOSEOUT: [
    { name: 'Project manager review', role: 'PROJECT_MANAGER' },
    { name: 'Project director approval', role: 'PROJECT_DIRECTOR' },
  ],
};

export const DEFAULT_UOMS: Array<[string, string, string]> = [
  ['NOS', 'Numbers', 'COUNT'],
  ['M', 'Metre', 'LENGTH'],
  ['RM', 'Running metre', 'LENGTH'],
  ['SQM', 'Square metre', 'AREA'],
  ['CUM', 'Cubic metre', 'VOLUME'],
  ['KG', 'Kilogram', 'WEIGHT'],
  ['MT', 'Metric tonne', 'WEIGHT'],
  ['BAG', 'Bag (50 kg)', 'COUNT'],
  ['LTR', 'Litre', 'VOLUME'],
  ['HR', 'Hour', 'TIME'],
  ['DAY', 'Day', 'TIME'],
  ['LS', 'Lump sum', 'LUMPSUM'],
  ['SET', 'Set', 'COUNT'],
];

/** Global permission catalogue (idempotent). */
export async function syncPermissions(db: Db) {
  for (const code of ALL_PERMISSIONS) {
    await db.permission.upsert({ where: { code }, create: { code, area: code.split('.')[0], description: permissionLabel(code) }, update: { description: permissionLabel(code) } });
  }
}

/** Creates an organisation with default roles, document types, units and workflows. Idempotent. */
export async function bootstrapOrganisation(db: Db, args: { code: string; name: string; isDemo?: boolean }) {
  await syncPermissions(db);
  const org = await db.organisation.upsert({
    where: { code: args.code },
    create: { code: args.code, name: args.name, isDemo: !!args.isDemo, settings: orgSettingsSchema.parse({}) as never },
    update: {},
  });
  for (const r of DEFAULT_ROLES) {
    const role = await db.role.upsert({ where: { orgId_code: { orgId: org.id, code: r.code } }, create: { orgId: org.id, code: r.code, name: r.name, description: r.description, isSystem: true }, update: { name: r.name, description: r.description } });
    await db.rolePermission.deleteMany({ where: { roleId: role.id } });
    await db.rolePermission.createMany({ data: [...new Set(r.permissions)].map((p) => ({ roleId: role.id, permissionCode: p })) });
  }
  for (const d of DEFAULT_DOC_TYPES) {
    await db.documentType.upsert({ where: { orgId_code: { orgId: org.id, code: d.code } }, create: { orgId: org.id, code: d.code, name: d.name, abbreviation: d.abbreviation, numberFormat: d.numberFormat, resetPolicy: d.resetPolicy }, update: {} });
  }
  for (const [code, name, dimension] of DEFAULT_UOMS) {
    await db.uom.upsert({ where: { orgId_code: { orgId: org.id, code } }, create: { orgId: org.id, code, name, dimension }, update: {} });
  }
  for (const [docType, steps] of Object.entries(DEFAULT_WORKFLOWS)) {
    const existing = await db.workflowDefinition.findFirst({ where: { orgId: org.id, projectId: null, docType } });
    if (existing) continue;
    await db.workflowDefinition.create({
      data: {
        orgId: org.id,
        docType,
        name: `${DEFAULT_DOC_TYPES.find((d) => d.code === docType)?.name ?? docType} approval`,
        steps: { create: steps.map((s, i) => ({ stepNo: i + 1, name: s.name, approverRoleCode: s.role, minAmount: s.min ?? null, maxAmount: s.max ?? null, slaHours: s.sla ?? 48, escalateToRoleCode: s.esc ?? null, requiredApprovals: s.required ?? 1 })) },
      },
    });
  }
  await upgradePoWorkflow(db, org.id);
  await ensureStandardNorms(db, org.id);
  return org;
}

const stepSpec = (steps: StepSpec[], i: number, db: { name: string; approverRoleCode: string | null; minAmount: unknown }) => {
  const s = steps[i];
  const min = db.minAmount === null ? undefined : String(Number(db.minAmount));
  return s && s.name === db.name && s.role === db.approverRoleCode && (s.min === undefined ? min === undefined || min === '0' : min === String(Number(s.min)));
};

/**
 * Moves an organisation whose PO workflow is still the previous default (PM → cost control ≥ 10 L → director ≥ 1 Cr)
 * to the current default (procurement manager → QS validation → management, for every PO). A workflow an
 * administrator changed is left alone. Requests already pending keep the steps they were submitted with.
 */
export async function upgradePoWorkflow(db: Db, orgId: string) {
  const def = await db.workflowDefinition.findFirst({ where: { orgId, projectId: null, docType: 'PO' }, include: { steps: { orderBy: { stepNo: 'asc' } } } });
  if (!def || def.steps.length !== PREVIOUS_PO_WORKFLOW.length || !def.steps.every((s, i) => stepSpec(PREVIOUS_PO_WORKFLOW, i, s))) return false;
  await db.workflowStep.deleteMany({ where: { definitionId: def.id } });
  await db.workflowStep.createMany({ data: DEFAULT_WORKFLOWS.PO.map((s, i) => ({ definitionId: def.id, stepNo: i + 1, name: s.name, approverRoleCode: s.role, minAmount: s.min ?? null, maxAmount: s.max ?? null, slaHours: s.sla ?? 48, escalateToRoleCode: s.esc ?? null, requiredApprovals: s.required ?? 1 })) });
  return true;
}
