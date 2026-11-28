/** Platform console for the people who run the service (PLATFORM_ADMIN_EMAILS). Everyone else gets "not found". */
import { Router } from 'express';
import { z } from 'zod';
import { prisma, transaction } from '../lib/prisma.js';
import { param, parseBody } from '../lib/http.js';
import { conflict } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { PLATFORM_PLANS, assertPlatformAdmin, companies, company, overview, reactivate, setPlan, suspend } from '../services/platform.js';

export const platformRouter = Router();

platformRouter.use((req, _res, next) => {
  assertPlatformAdmin(ctxOf(req), req);
  next();
});

platformRouter.get('/overview', async (_req, res) => {
  res.json(await overview(prisma));
});

platformRouter.get('/companies', async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const status = String(req.query.status ?? '');
  const plan = String(req.query.plan ?? '');
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize) || 25));
  const all = (await companies(prisma)).filter((c) => (!q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)) && (!status || c.status === status) && (!plan || c.plan === plan));
  res.json({ items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length, page, pageSize });
});

platformRouter.get('/companies/:id', async (req, res) => {
  res.json(await company(prisma, param(req, 'id')));
});

platformRouter.post('/companies/:id/plan', async (req, res) => {
  const ctx = ctxOf(req);
  const body = parseBody(z.object({ plan: z.enum(PLATFORM_PLANS), until: z.string().nullish(), cycle: z.enum(['MONTHLY', 'YEARLY']).nullish() }), req.body);
  const id = param(req, 'id');
  await company(prisma, id); // 404 for an unknown company
  await transaction((tx) => setPlan(tx, id, body, ctx.user.email));
  res.json(await company(prisma, id));
});

platformRouter.post('/companies/:id/suspend', async (req, res) => {
  const ctx = ctxOf(req);
  const { reason } = parseBody(z.object({ reason: z.string().trim().min(5, 'Say why (at least 5 characters)').max(300) }), req.body);
  const id = param(req, 'id');
  await company(prisma, id);
  if (id === ctx.orgId) throw conflict('You cannot suspend your own company');
  await transaction((tx) => suspend(tx, id, reason, ctx.user.email));
  res.json(await company(prisma, id));
});

platformRouter.post('/companies/:id/reactivate', async (req, res) => {
  const ctx = ctxOf(req);
  const id = param(req, 'id');
  await company(prisma, id);
  await transaction((tx) => reactivate(tx, id, ctx.user.email));
  res.json(await company(prisma, id));
});
