import { z } from 'zod';
import { MODULES, MODULES_ADDED_LATER } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';

export const orgSettingsSchema = z.object({
  taxIsCost: z.boolean().default(false),
  manpowerUniqueness: z.enum(['PROJECT_DATE_SHIFT_CONTRACTOR', 'PROJECT_DATE_SHIFT']).default('PROJECT_DATE_SHIFT_CONTRACTOR'),
  budgetCheckMode: z.enum(['WARN', 'BLOCK']).default('WARN'),
  priceTolerancePct: z.string().regex(/^\d+(\.\d+)?$/).default('0.02'),
  overReceiptTolerancePct: z.string().regex(/^\d+(\.\d+)?$/).default('0.00'),
  alertWarnPct: z.string().regex(/^\d+(\.\d+)?$/).default('0.95'),
  measurementDuplicateMode: z.enum(['BLOCK_UNLESS_REASON', 'WARN']).default('BLOCK_UNLESS_REASON'),
  autoBudgetRevisionFromVariation: z.boolean().default(true),
  visibleModules: z.array(z.string()).default(MODULES.map((m) => m.key)),
  /** Later modules already offered to this organisation (so hiding one sticks). */
  modulesOffered: z.array(z.string()).default([]),
  rounding: z.enum(['HALF_UP']).default('HALF_UP'),
  dataRetentionYears: z.number().int().min(1).max(50).default(10),
  // Daily labour report day rates (defaults from TOPROCK's productivity workbook); each report keeps the rates it was created with.
  masonDayRate: z.string().regex(/^\d+(\.\d{1,2})?$/).default('1300'),
  helperDayRate: z.string().regex(/^\d+(\.\d{1,2})?$/).default('1000'),
  // Markups a new tender estimate starts with (fractions); each project can change its own.
  estimateDefaults: z
    .object({ overheadPct: z.string().regex(/^0(\.\d{1,6})?$/), contingencyPct: z.string().regex(/^0(\.\d{1,6})?$/), profitPct: z.string().regex(/^0(\.\d{1,6})?$/) })
    .default({ overheadPct: '0.08', contingencyPct: '0.03', profitPct: '0.10' }),
  /** A tender with a BOQ is submitted only at an approved estimate version (ESTIMATE workflow). */
  tenderSubmitNeedsApprovedEstimate: z.boolean().default(true),
  /** Letterhead on client BOQs and other documents sent out. */
  letterhead: z
    .object({ legalName: z.string().max(200).default(''), address: z.string().max(500).default(''), phone: z.string().max(100).default(''), email: z.string().max(200).default(''), gstin: z.string().max(30).default(''), website: z.string().max(200).default('') })
    .default({ legalName: '', address: '', phone: '', email: '', gstin: '', website: '' }),
});

export type OrgSettings = z.infer<typeof orgSettingsSchema>;

export async function getOrgSettings(db: Db, orgId: string): Promise<OrgSettings> {
  const org = await db.organisation.findUnique({ where: { id: orgId }, select: { settings: true } });
  const s = orgSettingsSchema.parse(org?.settings ?? {});
  // Modules added after the organisation was set up are shown until an administrator hides them.
  for (const k of MODULES_ADDED_LATER) {
    if (s.modulesOffered.includes(k)) continue;
    if (!s.visibleModules.includes(k)) s.visibleModules.push(k);
    s.modulesOffered.push(k);
  }
  return s;
}
