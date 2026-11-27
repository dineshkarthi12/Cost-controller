import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { D } from '@toprock/shared';
import { prisma, transaction } from '../lib/prisma.js';
import { param, parseBody } from '../lib/http.js';
import { conflict, notFound, validationError } from '../lib/errors.js';
import { isoDate } from '../lib/dates.js';
import { ctxOf } from '../middleware/auth.js';
import { accessibleProjectIds, assertCan, can, type AccessContext } from '../services/access.js';
import { audit } from '../services/audit.js';
import { bestMatch, dedupKey, readStatement, type BookPayment } from '../services/bankRecon.js';

/**
 * Bank reconciliation (organisation level: one bank account serves every project). Statement lines are matched with
 * approved, non-cash payments and receipts of the projects where the user sees payables.
 */
export const bankRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

async function payableProjects(ctx: AccessContext) {
  return (await accessibleProjectIds(prisma, ctx)).filter((id) => can(ctx, 'payable.view', id));
}

/** Approved non-cash payments and receipts not yet matched to a bank line. */
async function openPayments(projectIds: string[], from?: Date, to?: Date) {
  return prisma.payment.findMany({
    where: { projectId: { in: projectIds }, status: 'APPROVED', method: { not: 'CASH' }, bankLine: null, ...(from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) },
    include: { party: { select: { name: true } }, project: { select: { code: true } } },
    orderBy: { date: 'asc' },
  });
}
const toBook = (p: { id: string; direction: string; date: Date; amount: unknown; reference: string | null }): BookPayment => ({ id: p.id, direction: p.direction, date: isoDate(p.date)!, amount: Number(D(String(p.amount)).toFixed(2)), reference: p.reference });

bankRouter.post('/statements', upload.single('file'), async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'payable.manage');
  const { account } = z.object({ account: z.string().trim().min(2).max(80) }).parse(req.body ?? {});
  if (!req.file) throw validationError('Choose the bank statement file (Excel or CSV)');
  let lines;
  try {
    lines = await readStatement(req.file.buffer, req.file.originalname);
  } catch {
    throw validationError('This file could not be read. Download the statement from the bank as Excel (.xlsx) or CSV.');
  }
  if (!lines.length) throw validationError('No transactions found: the sheet needs a header row with Date, Withdrawal/Debit and Deposit/Credit columns');
  const batch = crypto.randomUUID();
  const keys = lines.map(dedupKey);
  const existing = new Set((await prisma.bankStatementLine.findMany({ where: { orgId: ctx.orgId, account, dedupKey: { in: keys } }, select: { dedupKey: true } })).map((x) => x.dedupKey));
  const fresh = lines.filter((_, i) => !existing.has(keys[i]) && keys.indexOf(keys[i]) === i);
  const projectIds = await payableProjects(ctx);
  const dates = fresh.map((l) => l.date).sort();
  const pool = fresh.length ? (await openPayments(projectIds, new Date(new Date(dates[0]).getTime() - 8 * 86_400_000), new Date(new Date(dates[dates.length - 1]).getTime() + 8 * 86_400_000))).map(toBook) : [];
  let matched = 0;
  await transaction(async (tx) => {
    for (const l of fresh) {
      const m = bestMatch(l, pool);
      if (m) {
        pool.splice(pool.indexOf(m), 1);
        matched++;
      }
      await tx.bankStatementLine.create({ data: { orgId: ctx.orgId, account, date: new Date(`${l.date}T00:00:00Z`), description: l.description || '—', reference: l.reference, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2), balance: l.balance === null ? null : l.balance.toFixed(2), dedupKey: dedupKey(l), batch, createdById: ctx.user.id, ...(m ? { paymentId: m.id, matchMethod: 'AUTO', matchedAt: new Date(), matchedById: ctx.user.id } : {}) } });
    }
    await audit(tx, ctx, { action: 'IMPORT', entityType: 'bankStatement', entityId: batch, summary: `${account}: ${fresh.length} new line(s), ${lines.length - fresh.length} already uploaded, ${matched} matched automatically` });
  });
  res.status(201).json({ batch, read: lines.length, added: fresh.length, duplicates: lines.length - fresh.length, matched });
});

bankRouter.get('/accounts', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'payable.view');
  const rows = await prisma.bankStatementLine.groupBy({ by: ['account'], where: { orgId: ctx.orgId }, _count: { _all: true }, _max: { date: true } });
  res.json(rows.map((r) => ({ account: r.account, lines: r._count._all, lastDate: isoDate(r._max.date) })));
});

/** Statement lines with their matches, open payments of the period, and the summary. */
bankRouter.get('/reconciliation', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'payable.view');
  const q = z.object({ account: z.string().min(1), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
  const from = q.from ? new Date(`${q.from}T00:00:00Z`) : undefined;
  const to = q.to ? new Date(`${q.to}T23:59:59Z`) : undefined;
  const dateWhere = from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {};
  const lines = await prisma.bankStatementLine.findMany({ where: { orgId: ctx.orgId, account: q.account, ...dateWhere }, include: { payment: { include: { party: { select: { name: true } }, project: { select: { code: true } } } } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
  const projectIds = await payableProjects(ctx);
  const open = await openPayments(projectIds, from, to);
  const pay = (p: (typeof open)[number] | NonNullable<(typeof lines)[number]['payment']>) => ({ id: p.id, number: p.number, project: p.project.code, party: p.party.name, direction: p.direction, date: isoDate(p.date), amount: D(String(p.amount)).toFixed(2), reference: p.reference, method: p.method });
  const unmatched = lines.filter((l) => !l.paymentId);
  const sum = (xs: Array<{ debit?: unknown; credit?: unknown }>, k: 'debit' | 'credit') => xs.reduce((s, x) => s.plus(D(String(x[k] ?? 0))), D(0)).toFixed(2);
  const lastWithBalance = [...lines].reverse().find((l) => l.balance !== null);
  res.json({
    summary: {
      lines: lines.length,
      matched: lines.length - unmatched.length,
      unmatchedLines: unmatched.length,
      unmatchedDebits: sum(unmatched, 'debit'),
      unmatchedCredits: sum(unmatched, 'credit'),
      paymentsNotInBank: open.length,
      closingBalance: lastWithBalance ? D(String(lastWithBalance.balance)).toFixed(2) : null,
    },
    lines: lines.map((l) => ({ id: l.id, date: isoDate(l.date), description: l.description, reference: l.reference, debit: D(String(l.debit)).toFixed(2), credit: D(String(l.credit)).toFixed(2), balance: l.balance === null ? null : D(String(l.balance)).toFixed(2), matchMethod: l.matchMethod, payment: l.payment ? pay(l.payment) : null })),
    openPayments: open.map(pay),
  });
});

bankRouter.post('/lines/:id/match', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'payable.manage');
  const { paymentId } = parseBody(z.object({ paymentId: z.string() }), req.body);
  const out = await transaction(async (tx) => {
    const line = await tx.bankStatementLine.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId } });
    if (!line) throw notFound('Bank line');
    if (line.paymentId) throw conflict('This bank line is already matched; unmatch it first');
    const p = await tx.payment.findFirst({ where: { id: paymentId, projectId: { in: await payableProjects(ctx) }, status: 'APPROVED' }, include: { bankLine: true } });
    if (!p) throw notFound('Approved payment');
    if (p.bankLine) throw conflict(`${p.number} is already matched to another bank line`);
    const lineIsOut = D(String(line.debit)).gt(0);
    if ((p.direction === 'OUT') !== lineIsOut) throw validationError(lineIsOut ? 'A withdrawal matches a payment, not a receipt' : 'A deposit matches a receipt, not a payment');
    const lineAmt = lineIsOut ? D(String(line.debit)) : D(String(line.credit));
    if (!lineAmt.eq(D(String(p.amount)))) throw validationError(`Amounts differ: bank ${lineAmt.toFixed(2)}, ${p.number} ${D(String(p.amount)).toFixed(2)}`);
    const u = await tx.bankStatementLine.update({ where: { id: line.id }, data: { paymentId: p.id, matchMethod: 'MANUAL', matchedAt: new Date(), matchedById: ctx.user.id } });
    await audit(tx, ctx, { action: 'UPDATE', entityType: 'bankStatementLine', entityId: line.id, projectId: p.projectId, summary: `Bank line ${isoDate(line.date)} ${lineAmt.toFixed(2)} matched to ${p.number}` });
    return u;
  });
  res.json(out);
});

bankRouter.post('/lines/:id/unmatch', async (req, res) => {
  const ctx = ctxOf(req);
  assertCan(ctx, 'payable.manage');
  const line = await prisma.bankStatementLine.findFirst({ where: { id: param(req, 'id'), orgId: ctx.orgId } });
  if (!line) throw notFound('Bank line');
  if (!line.paymentId) return res.json(line);
  const u = await prisma.bankStatementLine.update({ where: { id: line.id }, data: { paymentId: null, matchMethod: null, matchedAt: null, matchedById: null } });
  await audit(prisma, ctx, { action: 'UPDATE', entityType: 'bankStatementLine', entityId: line.id, summary: `Bank line ${isoDate(line.date)} unmatched` });
  res.json(u);
});
