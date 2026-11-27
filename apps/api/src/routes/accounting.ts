import { Router } from 'express';
import { z } from 'zod';
import { D, humanize } from '@toprock/shared';
import { isoDate } from '../lib/dates.js';
import { prisma } from '../lib/prisma.js';
import { param } from '../lib/http.js';
import { validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { assertCan, assertProjectAccess } from '../services/access.js';
import { audit } from '../services/audit.js';
import { getOrgSettings } from '../services/settings.js';
import { DEFAULT_TALLY_LEDGERS, mastersXml, vouchersXml, type TallyLedgers, type TallyParty, type TallyVoucher } from '../services/tally.js';
import { panOf } from '../services/reports.js';

export const accountingRouter = Router({ mergeParams: true });

const KINDS = ['purchase', 'subcontract', 'expense', 'payment', 'sales'] as const;
type Kind = (typeof KINDS)[number];

const querySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kinds: z.string().optional(),
});

async function collect(orgId: string, projectId: string, q: { from: string; to: string; kinds?: string }) {
  const kinds = new Set<Kind>(q.kinds ? (q.kinds.split(',').filter((k) => (KINDS as readonly string[]).includes(k)) as Kind[]) : [...KINDS]);
  const from = new Date(`${q.from}T00:00:00Z`);
  const to = new Date(`${q.to}T23:59:59Z`);
  if (from > to) throw validationError('From must be on or before To');
  const settings = await getOrgSettings(prisma, orgId);
  // Empty names in Settings fall back to the defaults.
  const L: TallyLedgers = { ...DEFAULT_TALLY_LEDGERS, ...Object.fromEntries(Object.entries(settings.tallyLedgers).filter(([k, v]) => v.trim() && k in DEFAULT_TALLY_LEDGERS)) };
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true } });
  const vouchers: TallyVoucher[] = [];
  const parties = new Map<string, TallyParty>();
  const partyOf = (p: { name: string; taxId: string | null; pan: string | null; address: string | null; email: string | null }, group: TallyParty['group']) => {
    if (!parties.has(p.name)) parties.set(p.name, { name: p.name, group, gstin: p.taxId, pan: panOf(p.pan, p.taxId), address: p.address, email: p.email });
    return p.name;
  };
  const partySel = { select: { name: true, taxId: true, pan: true, address: true, email: true } } as const;
  const tag = (n: string, extra?: string | null) => [project.code, n, extra].filter(Boolean).join(' · ');

  if (kinds.has('purchase')) {
    const rows = await prisma.supplierInvoice.findMany({ where: { projectId, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] }, invoiceDate: { gte: from, lte: to } }, include: { supplier: partySel }, orderBy: { invoiceDate: 'asc' } });
    for (const r of rows) {
      const party = partyOf(r.supplier, 'Sundry Creditors');
      vouchers.push({
        remoteId: `toprock-${r.id}`, type: 'Purchase', date: isoDate(r.invoiceDate)!, number: r.number, reference: r.invoiceNo, partyLedger: party, narration: tag(r.number, `Supplier invoice ${r.invoiceNo}${r.description ? ` — ${r.description}` : ''}`),
        lines: [{ ledger: L.purchases, amount: D(r.subtotal).toFixed(2) }, { ledger: L.inputGst, amount: D(r.taxAmount).toFixed(2) }, { ledger: party, amount: D(r.subtotal).plus(D(r.taxAmount)).negated().toFixed(2) }],
      });
    }
  }
  if (kinds.has('subcontract')) {
    const rows = await prisma.contractorBill.findMany({ where: { projectId, status: { in: ['CERTIFIED', 'PARTIALLY_PAID', 'PAID'] }, certifiedAt: { gte: from, lte: to } }, include: { contractor: partySel }, orderBy: { certifiedAt: 'asc' } });
    for (const r of rows) {
      const party = partyOf(r.contractor, 'Sundry Creditors');
      vouchers.push({
        remoteId: `toprock-${r.id}`, type: 'Journal', date: isoDate(r.certifiedAt)!, number: r.number, reference: r.contractorInvoiceNo, partyLedger: party, narration: tag(r.number, `RA bill ${isoDate(r.periodFrom)} to ${isoDate(r.periodTo)}`),
        lines: [
          { ledger: L.subcontract, amount: D(r.currentWorkValue).toFixed(2) },
          { ledger: L.inputGst, amount: D(r.taxAmount).toFixed(2) },
          { ledger: party, amount: D(r.netPayable).negated().toFixed(2) },
          { ledger: L.retentionPayable, amount: D(r.retention).negated().toFixed(2) },
          { ledger: L.contractorAdvance, amount: D(r.advanceRecovery).negated().toFixed(2) },
          { ledger: L.tdsPayable, amount: D(r.tdsAmount).negated().toFixed(2) },
          { ledger: L.otherDeductions, amount: D(r.otherDeductions).negated().toFixed(2) },
        ],
      });
    }
  }
  if (kinds.has('expense')) {
    const rows = await prisma.expense.findMany({ where: { projectId, status: 'APPROVED', date: { gte: from, lte: to } }, orderBy: { date: 'asc' } });
    const payees = new Map((await prisma.party.findMany({ where: { id: { in: rows.map((r) => r.payeeId).filter((x): x is string => !!x) } }, select: { id: true, ...partySel.select } })).map((p) => [p.id, p]));
    for (const r of rows) {
      const payee = r.payeeId ? payees.get(r.payeeId) : undefined;
      const payeeName = payee?.name ?? null;
      const credit = payee ? partyOf(payee, 'Sundry Creditors') : L.cash;
      vouchers.push({
        remoteId: `toprock-${r.id}`, type: 'Journal', date: isoDate(r.date)!, number: r.number, reference: r.externalRef, partyLedger: payeeName ? credit : null, narration: tag(r.number, `${r.description}${!payeeName && r.payeeName ? ` — paid to ${r.payeeName}` : ''}`),
        lines: [{ ledger: `${L.expensesPrefix} - ${humanize(r.category)}`, amount: D(r.amountBeforeTax).toFixed(2) }, { ledger: L.inputGst, amount: D(r.taxAmount).toFixed(2) }, { ledger: credit, amount: D(r.amountBeforeTax).plus(D(r.taxAmount)).negated().toFixed(2) }],
      });
    }
  }
  if (kinds.has('payment')) {
    const rows = await prisma.payment.findMany({ where: { projectId, status: 'APPROVED', date: { gte: from, lte: to } }, include: { party: { select: { name: true, taxId: true, pan: true, address: true, email: true, kinds: true } } }, orderBy: { date: 'asc' } });
    for (const r of rows) {
      const isIn = r.direction === 'IN';
      const party = partyOf(r.party, isIn || r.party.kinds.includes('CLIENT') ? 'Sundry Debtors' : 'Sundry Creditors');
      const bank = r.method === 'CASH' ? L.cash : L.bank;
      const amt = D(r.amount);
      vouchers.push({
        remoteId: `toprock-${r.id}`, type: isIn ? 'Receipt' : 'Payment', date: isoDate(r.date)!, number: r.number, reference: r.reference, partyLedger: party, narration: tag(r.number, `${humanize(r.method)}${r.reference ? ` ${r.reference}` : ''}${r.remarks ? ` — ${r.remarks}` : ''}`),
        lines: isIn ? [{ ledger: bank, amount: amt.toFixed(2) }, { ledger: party, amount: amt.negated().toFixed(2) }] : [{ ledger: party, amount: amt.toFixed(2) }, { ledger: bank, amount: amt.negated().toFixed(2) }],
      });
    }
  }
  if (kinds.has('sales')) {
    const proj = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { client: partySel } });
    const rows = await prisma.clientBill.findMany({ where: { projectId, status: { in: ['CERTIFIED', 'PARTIALLY_PAID', 'PAID'] }, OR: [{ invoiceDate: { gte: from, lte: to } }, { invoiceDate: null, certifiedAt: { gte: from, lte: to } }] }, orderBy: { billSeq: 'asc' } });
    for (const r of rows) {
      if (!proj.client) throw validationError('The project has no client party, so client bills cannot be exported');
      const party = partyOf(proj.client, 'Sundry Debtors');
      const certifiedNote = r.certifiedAmount && !D(r.certifiedAmount).eq(D(r.netAmount)) ? ` (client certified ${D(r.certifiedAmount).toFixed(2)})` : '';
      vouchers.push({
        remoteId: `toprock-${r.id}`, type: 'Sales', date: isoDate(r.invoiceDate ?? r.certifiedAt)!, number: r.invoiceNo ?? r.number, reference: r.number, partyLedger: party, narration: tag(r.number, `Client RA bill ${isoDate(r.periodFrom)} to ${isoDate(r.periodTo)}${certifiedNote}`),
        lines: [
          { ledger: party, amount: D(r.netAmount).toFixed(2) },
          { ledger: L.retentionReceivable, amount: D(r.retention).toFixed(2) },
          { ledger: L.clientAdvance, amount: D(r.advanceRecovery).toFixed(2) },
          { ledger: L.clientDeductions, amount: D(r.otherDeductions).toFixed(2) },
          { ledger: L.sales, amount: D(r.currentWorkValue).negated().toFixed(2) },
          { ledger: L.outputGst, amount: D(r.taxAmount).negated().toFixed(2) },
        ],
      });
    }
  }
  vouchers.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  return { vouchers, parties: [...parties.values()], ledgers: L, project };
}

const fileName = (code: string, q: { from: string; to: string }, what: string) => `${code}-tally-${what}-${q.from}-to-${q.to}.xml`;

/** What the export will contain: counts and totals by kind, before downloading. */
accountingRouter.get('/tally/preview', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  await assertProjectAccess(prisma, ctx, projectId);
  assertCan(ctx, 'payable.view', projectId);
  const q = querySchema.parse(req.query);
  const { vouchers, parties, ledgers } = await collect(ctx.orgId, projectId, q);
  const byType = new Map<string, { count: number; amount: ReturnType<typeof D> }>();
  for (const v of vouchers) {
    const debit = v.lines.reduce((s, l) => (D(l.amount).gt(0) ? s.plus(D(l.amount)) : s), D(0));
    const e = byType.get(v.type) ?? { count: 0, amount: D(0) };
    byType.set(v.type, { count: e.count + 1, amount: e.amount.plus(debit) });
  }
  res.json({ vouchers: vouchers.length, parties: parties.length, byType: [...byType].map(([type, e]) => ({ type, count: e.count, amount: e.amount.toFixed(2) })), ledgers });
});

accountingRouter.get('/tally', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  await assertProjectAccess(prisma, ctx, projectId);
  assertCan(ctx, 'payable.view', projectId);
  const q = querySchema.parse(req.query);
  const { vouchers, ledgers, project } = await collect(ctx.orgId, projectId, q);
  const xml = vouchersXml(vouchers, ledgers.company);
  await audit(prisma, ctx, { action: 'EXPORT', entityType: 'tally', projectId, summary: `Tally vouchers ${q.from} to ${q.to}: ${vouchers.length} voucher(s)` });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(project.code, q, 'vouchers')}"`);
  res.send(xml);
});

accountingRouter.get('/tally/masters', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  await assertProjectAccess(prisma, ctx, projectId);
  assertCan(ctx, 'payable.view', projectId);
  const q = querySchema.parse(req.query);
  const { parties, ledgers, project } = await collect(ctx.orgId, projectId, q);
  await audit(prisma, ctx, { action: 'EXPORT', entityType: 'tally', projectId, summary: `Tally party ledgers ${q.from} to ${q.to}: ${parties.length}` });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(project.code, q, 'ledgers')}"`);
  res.send(mastersXml(parties, ledgers.company));
});
