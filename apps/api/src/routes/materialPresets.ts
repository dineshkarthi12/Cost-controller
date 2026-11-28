import { Router } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { MATERIAL_PRESETS, MATERIAL_RATE_BASIS, type MaterialPreset, PRODUCT_NAME } from '@toprock/shared';
import { prisma, transaction } from '../lib/prisma.js';
import { parseBody } from '../lib/http.js';
import { validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { assertCan } from '../services/access.js';
import { audit } from '../services/audit.js';
import { DEFAULT_UOMS } from '../services/bootstrap.js';
import { repriceBomForMaterials } from '../services/materialRates.js';

/**
 * Ready-made material list: see which presets the organisation already has (and at what rate), add the chosen
 * ones in one go, fill blank standard rates from the list's indicative rates, and download the whole list with
 * its rates as Excel for checking.
 */
export const materialPresetsRouter = Router();

const norm = (s: string) => s.trim().toLowerCase();

type OrgMaterial = { id: string; code: string; name: string; unit: string; standardRate: { toString(): string } | null };

/** The organisation's materials, found by code or by name (case-insensitive), so a preset is never added twice. */
async function orgMaterials(orgId: string) {
  const rows: OrgMaterial[] = await prisma.material.findMany({ where: { orgId }, select: { id: true, code: true, name: true, unit: true, standardRate: true } });
  const byCode = new Map(rows.map((r) => [norm(r.code), r]));
  const byName = new Map(rows.map((r) => [norm(r.name), r]));
  return { rows, find: (m: Pick<MaterialPreset, 'code' | 'name'>) => byCode.get(norm(m.code)) ?? byName.get(norm(m.name)) };
}

/** The preset a material came from: same code, else same name. Only when the unit is the same is its rate comparable. */
const PRESET_BY_CODE = new Map(MATERIAL_PRESETS.map((p) => [norm(p.code), p]));
const PRESET_BY_NAME = new Map(MATERIAL_PRESETS.map((p) => [norm(p.name), p]));
export function presetFor(m: { code: string; name: string; unit: string }): MaterialPreset | undefined {
  const p = PRESET_BY_CODE.get(norm(m.code)) ?? PRESET_BY_NAME.get(norm(m.name));
  return p && p.unit === m.unit ? p : undefined;
}

materialPresetsRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.view');
  const org = await orgMaterials(ctx.orgId);
  res.json(
    MATERIAL_PRESETS.map((m) => {
      const mine = org.find(m);
      return { ...m, exists: !!mine, currentRate: mine?.standardRate?.toString() ?? null };
    }),
  );
});

/** The whole preset list with its indicative rates, and the organisation's own rate beside it, for checking in Excel. */
materialPresetsRouter.get('/export', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.view');
  const org = await orgMaterials(ctx.orgId);
  const wb = new ExcelJS.Workbook();
  wb.creator = PRODUCT_NAME;
  const ws = wb.addWorksheet('Material rates');
  ws.addRow([`${PRODUCT_NAME} — Material preset list with indicative rates`]).font = { bold: true, size: 14, color: { argb: 'FF14306B' } };
  ws.addRow([MATERIAL_RATE_BASIS]).font = { italic: true, color: { argb: 'FF5B6475' } };
  ws.addRow([`${MATERIAL_PRESETS.length} materials. “Our rate” is the standard rate in your material list, where the material has been added.`]).font = { italic: true, color: { argb: 'FF5B6475' } };
  ws.addRow([]);
  const cols = ['Trade', 'Category', 'Code', 'Material', 'Specification', 'Unit', 'Indicative rate (₹)', 'In our list', 'Our rate (₹)', 'Difference %', 'Checked rate (₹)', 'Remarks'];
  const header = ws.addRow(cols);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14306B' } }));
  for (const m of MATERIAL_PRESETS) {
    const mine = org.find(m);
    const ours = mine?.standardRate ? Number(mine.standardRate.toString()) : null;
    const diff = ours !== null && mine!.unit === m.unit ? (ours - m.rate) / m.rate : null;
    ws.addRow([m.trade, m.category, m.code, m.name, m.specification ?? '', m.unit, m.rate, mine ? 'Yes' : 'No', ours, diff, null, '']);
  }
  const widths = [16, 30, 18, 46, 28, 7, 16, 10, 14, 12, 16, 30];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  for (const c of [7, 9, 11]) ws.getColumn(c).numFmt = '#,##0.00';
  ws.getColumn(10).numFmt = '0.0%';
  ws.views = [{ state: 'frozen', ySplit: 5 }];
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + MATERIAL_PRESETS.length, column: cols.length } };
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Material_preset_rates.xlsx"');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
});

const rate = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => v === '' || (/^\d+(\.\d{1,4})?$/.test(v) && Number(v) < 1e12), 'Enter a number with up to 4 decimals')
  .optional();
const addSchema = z.object({
  items: z.array(z.object({ code: z.string().trim().min(1), standardRate: rate, reorderLevel: rate })).min(1, 'Choose at least one material').max(2000),
});

materialPresetsRouter.post('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.manage');
  const { items } = parseBody(addSchema, req.body);
  const byCode = new Map(MATERIAL_PRESETS.map((m) => [m.code, m]));
  const unknown = items.filter((i) => !byCode.has(i.code)).map((i) => i.code);
  if (unknown.length) throw validationError(`Not in the preset list: ${unknown.slice(0, 10).join(', ')}`);

  const result = await transaction(async (tx) => {
    const rows = await tx.material.findMany({ where: { orgId: ctx.orgId }, select: { code: true, name: true } });
    const codes = new Set(rows.map((r) => norm(r.code)));
    const names = new Set(rows.map((r) => norm(r.name)));
    const created: string[] = [];
    const skipped: Array<{ code: string; reason: string }> = [];
    const data: Array<{ orgId: string; code: string; name: string; category: string; unit: string; specification: string | null; standardRate: string | null; reorderLevel: string | null }> = [];
    for (const i of items) {
      const m = byCode.get(i.code)!;
      if (codes.has(norm(m.code)) || names.has(norm(m.name))) {
        skipped.push({ code: m.code, reason: 'Already in the material list' });
        continue;
      }
      data.push({ orgId: ctx.orgId, code: m.code, name: m.name, category: m.category, unit: m.unit, specification: m.specification ?? null, standardRate: i.standardRate || null, reorderLevel: i.reorderLevel || null });
      codes.add(norm(m.code));
      names.add(norm(m.name));
      created.push(m.code);
    }
    // The unit list starts with these units, but an administrator may have removed one.
    // One write per unit and one for all materials, so several hundred presets stay well inside the transaction timeout.
    for (const unit of new Set(data.map((d) => d.unit))) {
      const uom = DEFAULT_UOMS.find(([c]) => c === unit);
      if (uom) await tx.uom.upsert({ where: { orgId_code: { orgId: ctx.orgId, code: uom[0] } }, create: { orgId: ctx.orgId, code: uom[0], name: uom[1], dimension: uom[2] }, update: {} });
    }
    if (data.length) await tx.material.createMany({ data });
    if (created.length) await audit(tx, ctx, { action: 'CREATE', entityType: 'material', summary: `${created.length} material(s) added from the preset list: ${created.join(', ')}` });
    return { created, skipped };
  });
  res.status(201).json(result);
});

const fillSchema = z.object({ materialIds: z.array(z.string().min(1)).max(5000).optional() });

/**
 * Gives materials without a standard rate the indicative rate of the preset they came from (same code or name,
 * same unit). Rates already entered are never changed. BOM lines that follow these materials are re-priced.
 */
materialPresetsRouter.post('/fill-rates', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.manage');
  const { materialIds } = parseBody(fillSchema, req.body);
  const out = await transaction(async (tx) => {
    const blank = await tx.material.findMany({ where: { orgId: ctx.orgId, standardRate: null, ...(materialIds ? { id: { in: materialIds } } : {}) }, select: { id: true, code: true, name: true, unit: true } });
    const updated: Array<{ id: string; code: string; rate: number }> = [];
    for (const m of blank) {
      const p = presetFor(m);
      if (!p) continue;
      await tx.material.update({ where: { id: m.id }, data: { standardRate: String(p.rate) } });
      updated.push({ id: m.id, code: m.code, rate: p.rate });
    }
    if (!updated.length) return { updated: 0, codes: [] as string[], repriced: { lines: 0, projects: 0 } };
    await audit(tx, ctx, { action: 'UPDATE', entityType: 'material', summary: `Standard rate filled from the preset list's indicative rates for ${updated.length} material(s): ${updated.map((u) => `${u.code} ${u.rate}`).join(', ')}` });
    const repriced = await repriceBomForMaterials(tx, ctx, updated.map((u) => u.id), 'rates filled from the preset list');
    return { updated: updated.length, codes: updated.map((u) => u.code), repriced };
  });
  res.json(out);
});
