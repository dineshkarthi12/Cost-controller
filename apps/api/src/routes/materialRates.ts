import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { D, MATERIAL_PRESETS } from '@toprock/shared';
import { config } from '../config.js';
import { DEFAULT_UOMS } from '../services/bootstrap.js';
import { readTable } from './imports.js';
import { prisma, transaction } from '../lib/prisma.js';
import { param, parseBody } from '../lib/http.js';
import { notFound, validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { assertCan } from '../services/access.js';
import { audit } from '../services/audit.js';
import { repriceBomForMaterials } from '../services/materialRates.js';
import { presetFor } from './materialPresets.js';

/** One place for material rates: every material with its standard, last and average purchase rates and where it is used. */
export const materialRatesRouter = Router();

materialRatesRouter.get('/', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.view');
  const [materials, usage] = await Promise.all([
    prisma.material.findMany({
      where: { orgId: ctx.orgId },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      select: { id: true, code: true, name: true, category: true, unit: true, isActive: true, standardRate: true, lastPurchaseRate: true, avgPurchaseRate: true, lastPurchaseDate: true, lastPurchaseRef: true, updatedAt: true },
    }),
    prisma.bomLine.findMany({ where: { materialId: { not: null }, bomItem: { project: { orgId: ctx.orgId } } }, select: { materialId: true, rateSource: true, bomItem: { select: { project: { select: { code: true } } } } } }),
  ]);
  const use = new Map<string, { lines: number; following: number; projects: Set<string> }>();
  for (const l of usage) {
    const u = use.get(l.materialId!) ?? { lines: 0, following: 0, projects: new Set<string>() };
    u.lines++;
    if (l.rateSource === 'MATERIAL') u.following++;
    u.projects.add(l.bomItem.project.code);
    use.set(l.materialId!, u);
  }
  res.json(
    materials.map((m) => {
      const u = use.get(m.id);
      const preset = presetFor(m);
      return { ...m, presetRate: preset ? String(preset.rate) : null, bomLines: u?.lines ?? 0, bomLinesFollowing: u?.following ?? 0, projects: u ? [...u.projects].sort() : [] };
    }),
  );
});

const rateSchema = z.object({
  standardRate: z.union([z.string().trim().regex(/^\d+(\.\d{1,4})?$/, 'Enter a rate with up to 4 decimals'), z.null()]),
});

/** Changes the standard rate; BOM lines in every project that take their rate from this material follow at once. */
materialRatesRouter.put('/:id', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.manage');
  const { standardRate } = parseBody(rateSchema, req.body);
  const out = await transaction(async (tx) => {
    const m = await tx.material.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId } });
    if (!m) throw notFound('Material');
    const u = await tx.material.update({ where: { id: m.id }, data: { standardRate } });
    await audit(tx, ctx, { action: 'UPDATE', entityType: 'material', entityId: m.id, summary: `Standard rate of ${m.code} ${m.standardRate?.toString() ?? '—'} → ${standardRate ?? '—'}`, before: { standardRate: m.standardRate?.toString() ?? null }, after: { standardRate } });
    const repriced = await repriceBomForMaterials(tx, ctx, [m.id], `rate of ${m.code} changed`);
    return { material: u, repriced };
  });
  res.json(out);
});

/* ------------------------------------------------------------------ Rates from Excel */

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
const normHead = (s: string) => s.toLowerCase().replace(/[₹().:]/g, ' ').replace(/\s+/g, ' ').trim();
/** Rate columns in order of preference. A "Checked rate" column (from the rate list download) wins over the others. */
const RATE_COLUMNS: RegExp[] = [/^checked rate/, /^(new|correct|corrected|revised|verified) rate/, /^standard rate/, /^rate\b/, /^our rate/, /^unit rate/];
const CODE_COLUMNS: RegExp[] = [/^code$/, /^material code$/, /^item code$/];

export type RateUploadStatus = 'CHANGE' | 'SAME' | 'ADD' | 'NOT_FOUND' | 'INVALID' | 'DUPLICATE';
export interface RateUploadRow {
  row: number;
  code: string;
  name: string | null;
  unit: string | null;
  currentRate: string | null;
  /** Indicative rate of the preset with this code (same unit), to catch typing mistakes. */
  listRate: string | null;
  newRate: string | null;
  status: RateUploadStatus;
  note?: string;
}

/** Reads code + rate rows from the uploaded table and compares them with the organisation's materials. Saves nothing. */
export async function readRateTable(orgId: string, table: string[][]) {
  let headerAt = -1;
  let codeCol = -1;
  let rateCol = -1;
  for (let i = 0; i < Math.min(30, table.length) && headerAt < 0; i++) {
    const heads = table[i].map(normHead);
    const c = heads.findIndex((h) => CODE_COLUMNS.some((re) => re.test(h)));
    if (c < 0) continue;
    for (const re of RATE_COLUMNS) {
      const r = heads.findIndex((h) => re.test(h));
      if (r >= 0) {
        headerAt = i;
        codeCol = c;
        rateCol = r;
        break;
      }
    }
  }
  if (headerAt < 0) throw validationError('No header row with a “Code” column and a rate column (“Checked rate”, “New rate”, “Standard rate” or “Rate”) was found in the first 30 rows.');
  const rateColumn = table[headerAt][rateCol];
  const mats = await prisma.material.findMany({ where: { orgId }, select: { id: true, code: true, name: true, unit: true, standardRate: true } });
  const byCode = new Map(mats.map((m) => [m.code.trim().toUpperCase(), m]));
  const presets = new Map(MATERIAL_PRESETS.map((p) => [p.code.toUpperCase(), p]));
  const rows: RateUploadRow[] = [];
  const seen = new Set<string>();
  let blank = 0;
  for (let i = headerAt + 1; i < table.length; i++) {
    const code = (table[i][codeCol] ?? '').trim();
    const raw = (table[i][rateCol] ?? '').trim();
    if (!code) continue;
    if (!raw) {
      blank++;
      continue;
    }
    const key = code.toUpperCase();
    const m = byCode.get(key);
    const p = presets.get(key);
    const base: RateUploadRow = { row: i + 1, code: m?.code ?? p?.code ?? code, name: m?.name ?? p?.name ?? null, unit: m?.unit ?? p?.unit ?? null, currentRate: m?.standardRate?.toString() ?? null, listRate: p && (!m || m.unit === p.unit) ? String(p.rate) : null, newRate: null, status: 'INVALID' };
    // "₹ 1,250.50", "1250/-" → 1250.50
    const num = /^[^\d-]*(-?\d[\d,]*(\.\d+)?)\s*(\/-)?\s*$/.exec(raw);
    const value = num ? num[1].replace(/,/g, '') : null;
    if (!value || !/^\d+(\.\d{1,4})?$/.test(value) || Number(value) >= 1e12) {
      rows.push({ ...base, note: `“${raw}” is not a rate (a positive number with up to 4 decimals)` });
      continue;
    }
    const newRate = D(value).toString();
    if (seen.has(key)) {
      rows.push({ ...base, newRate, status: 'DUPLICATE', note: 'Code appears more than once; the first row is used' });
      continue;
    }
    seen.add(key);
    if (m) rows.push({ ...base, newRate, status: m.standardRate !== null && D(m.standardRate.toString()).eq(D(newRate)) ? 'SAME' : 'CHANGE' });
    else if (p) rows.push({ ...base, newRate, status: 'ADD', note: 'Not in your material list yet; can be added from the preset list with this rate' });
    else rows.push({ ...base, newRate, status: 'NOT_FOUND', note: 'No material with this code' });
  }
  const count = (s: RateUploadStatus) => rows.filter((r) => r.status === s).length;
  return { rateColumn, rows, summary: { change: count('CHANGE'), same: count('SAME'), add: count('ADD'), notFound: count('NOT_FOUND'), invalid: count('INVALID'), duplicate: count('DUPLICATE'), blank } };
}

/** Preview of an Excel / CSV of material codes and rates (e.g. the rate list download with “Checked rate” filled in). */
materialRatesRouter.post('/upload', upload.single('file'), async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.manage');
  if (!req.file) throw validationError('Choose a file');
  res.json(await readRateTable(ctx.orgId, await readTable(req.file)));
});

const applySchema = z.object({
  items: z.array(z.object({ code: z.string().trim().min(1).max(100), rate: z.string().trim().regex(/^\d+(\.\d{1,4})?$/, 'Enter a rate with up to 4 decimals') })).min(1, 'Nothing to apply').max(5000),
  addMissing: z.boolean().default(false),
});

/** Applies the previewed rates: changes standard rates, optionally adds preset materials, re-prices BOM lines, one audit entry. */
materialRatesRouter.post('/upload/apply', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'material.manage');
  const { items, addMissing } = parseBody(applySchema, req.body);
  const out = await transaction(async (tx) => {
    const mats = await tx.material.findMany({ where: { orgId: ctx.orgId }, select: { id: true, code: true, name: true, standardRate: true } });
    const byCode = new Map(mats.map((m) => [m.code.trim().toUpperCase(), m]));
    const names = new Set(mats.map((m) => m.name.trim().toLowerCase()));
    const presets = new Map(MATERIAL_PRESETS.map((p) => [p.code.toUpperCase(), p]));
    const changed: Array<{ id: string; code: string; from: string | null; to: string }> = [];
    const added: string[] = [];
    const skipped: string[] = [];
    const done = new Set<string>();
    for (const it of items) {
      const key = it.code.toUpperCase();
      if (done.has(key)) continue;
      done.add(key);
      const rate = D(it.rate).toString();
      const m = byCode.get(key);
      if (m) {
        if (m.standardRate !== null && D(m.standardRate.toString()).eq(D(rate))) continue;
        await tx.material.update({ where: { id: m.id }, data: { standardRate: rate } });
        changed.push({ id: m.id, code: m.code, from: m.standardRate?.toString() ?? null, to: rate });
        continue;
      }
      const p = presets.get(key);
      if (p && addMissing && !names.has(p.name.toLowerCase())) {
        const uom = DEFAULT_UOMS.find(([c]) => c === p.unit);
        if (uom) await tx.uom.upsert({ where: { orgId_code: { orgId: ctx.orgId, code: uom[0] } }, create: { orgId: ctx.orgId, code: uom[0], name: uom[1], dimension: uom[2] }, update: {} });
        await tx.material.create({ data: { orgId: ctx.orgId, code: p.code, name: p.name, category: p.category, unit: p.unit, specification: p.specification ?? null, standardRate: rate } });
        names.add(p.name.toLowerCase());
        added.push(p.code);
        continue;
      }
      skipped.push(it.code);
    }
    if (changed.length || added.length) {
      await audit(tx, ctx, {
        action: 'UPDATE',
        entityType: 'material',
        summary: `Rates from Excel: ${changed.length} standard rate(s) changed${changed.length ? ` (${changed.map((c) => `${c.code} ${c.from ?? '—'} → ${c.to}`).join(', ')})` : ''}${added.length ? `; ${added.length} material(s) added from the preset list (${added.join(', ')})` : ''}`,
      });
    }
    const repriced = changed.length ? await repriceBomForMaterials(tx, ctx, changed.map((c) => c.id), 'rates uploaded from Excel') : { lines: 0, projects: 0 };
    return { changed: changed.length, added: added.length, skipped, repriced };
  });
  res.json(out);
});
