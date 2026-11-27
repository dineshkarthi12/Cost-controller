/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { approveAll, day, ledger, prisma, setupWorld, type World } from './helpers.js';

let w: World;
let boq: any;
let sc: any;
beforeAll(async () => {
  w = await setupWorld();
  boq = await w.c.qs.ok.post(`${w.P}/r/boqItems`, { itemCode: 'B-1', description: 'RCC M30', section: 'Structure', unit: 'CUM', contractQty: '1000', estimatedQty: '1000', unitRate: '9000', costCodeId: w.cc.subcon.id });
  sc = await w.c.bill.ok.post(`${w.P}/r/subcontracts`, { contractorId: w.sub.id, title: 'RCC labour', costCodeId: w.cc.subcon.id, startDate: day(-30), endDate: day(200), retentionPct: '0.05', advanceAmount: '0', advanceRecoveryPct: '0', taxRate: '0.18', paymentTermsDays: 30, items: [{ boqItemId: boq.id, description: 'RCC labour', unit: 'CUM', qty: '1000', rate: '2000' }] });
  await w.c.bill.ok.post(`${w.P}/r/subcontracts/${sc.id}/submit`);
  await approveAll(w, sc.id, ['pm', 'cc']);
});

async function measurement(qty: string) {
  return w.c.qs.ok.post(`${w.P}/r/measurements`, { type: 'MB', boqItemId: boq.id, contractorId: w.sub.id, subcontractId: sc.id, measuredOn: day(-2), location: `Level ${Math.random().toString(36).slice(2, 6)}`, nos: '1', length: qty });
}

describe('subcontract commitment', () => {
  it('an approved subcontract commits its value', async () => {
    expect(await ledger(w.project.id, w.cc.subcon.id)).toEqual({ COMMITMENT: '2000000.00', ACCRUAL: '0.00', ACTUAL: '0.00' });
  });
});

describe('measurement verification and certification', () => {
  let m: any;
  it('the recorder cannot verify their own measurement', async () => {
    m = await measurement('100');
    expect(Number(m.calculatedQty)).toBe(100);
    await w.c.qs.ok.post(`${w.P}/measurements/${m.id}/submit-for-verification`);
    const r = await w.c.qs.post(`${w.P}/measurements/${m.id}/verify`, { verifiedQty: '100' });
    expect(r.status).toBe(403);
  });

  it('site verification records the variance and certification makes it billable', async () => {
    await w.c.se.ok.post(`${w.P}/measurements/${m.id}/verify`, { verifiedQty: '95', note: 'Overlap at grid line' });
    const v = await w.c.qs.ok.get(`${w.P}/r/measurements/${m.id}`);
    expect(v.status).toBe('VERIFIED');
    expect(Number(v.variance)).toBe(-5);
    await w.c.qs.ok.post(`${w.P}/r/measurements/${m.id}/submit`);
    await approveAll(w, m.id, ['pm']);
    expect((await w.c.qs.ok.get(`${w.P}/r/measurements/${m.id}`)).status).toBe('CERTIFIED');
  });

  it('reported progress alone never creates a billable quantity', async () => {
    const r = await w.c.bill.post(`${w.P}/billing/contractor-bills`, { subcontractId: sc.id, periodFrom: day(-60), periodTo: day(-40) });
    expect(r.status).toBe(422);
  });
});

describe('RA bill', () => {
  let bill: any;
  it('is computed on the server from certified quantities with retention and tax', async () => {
    bill = await w.c.bill.ok.post(`${w.P}/billing/contractor-bills`, { subcontractId: sc.id, periodFrom: day(-30), periodTo: day(0), contractorInvoiceNo: 'KC-1' });
    expect(Number(bill.currentWorkValue)).toBe(190000); // 95 × 2000
    expect(Number(bill.retention)).toBe(9500); // 5 %
    expect(Number(bill.taxAmount)).toBe(34200); // 18 % of work value
    expect(Number(bill.netPayable)).toBe(190000 - 9500 + 34200);
  });

  it('the same certified quantity cannot be billed twice', async () => {
    const r = await w.c.bill.post(`${w.P}/billing/contractor-bills`, { subcontractId: sc.id, periodFrom: day(-30), periodTo: day(0) });
    expect(r.status).toBe(422);
  });

  it('certification posts actual cost and relieves the subcontract commitment by the same amount', async () => {
    await w.c.bill.ok.post(`${w.P}/billing/contractor-bills/${bill.id}/submit`);
    await approveAll(w, bill.id, ['pm', 'cc']);
    expect(await ledger(w.project.id, w.cc.subcon.id)).toEqual({ COMMITMENT: '1810000.00', ACCRUAL: '0.00', ACTUAL: '190000.00' });
  });

  it('cost position reflects incurred + committed without double counting', async () => {
    const b = await w.c.cc.ok.get(`${w.P}/budget`);
    const row = b.rows.find((r: any) => r.costCodeId === w.cc.subcon.id);
    expect(Number(row.position.incurred)).toBe(190000);
    expect(Number(row.position.openCommitments)).toBe(1810000);
    // Remaining = BAC − incurred − commitments
    expect(Number(row.position.remainingBudget)).toBe(3000000 - 190000 - 1810000);
    expect(Number(row.position.eac)).toBe(Number(row.position.incurred) + Number(row.position.etc));
  });
});

describe('retention release', () => {
  const payOut = (allocations: any[]) => w.c.ap.ok.post(`${w.P}/r/payments`, { direction: 'OUT', partyId: w.sub.id, date: day(0), method: 'BANK_TRANSFER', reference: `REL-${Math.random().toString(36).slice(2, 7)}`, allocations });
  const held = async () => (await w.c.fin.ok.get(`${w.P}/billing/subcontract-summary`)).find((r: any) => r.id === sc.id);

  it('releases retention up to what was held, without touching the bill payment', async () => {
    const bill = await prisma.contractorBill.findFirstOrThrow({ where: { subcontractId: sc.id, status: 'CERTIFIED' } });
    expect(Number(bill.retention)).toBe(9500);
    expect(Number((await held()).retentionHeld)).toBe(9500);

    const part = await payOut([{ contractorBillId: bill.id, amount: '5000', retentionRelease: true }]);
    await w.c.ap.ok.post(`${w.P}/r/payments/${part.id}/submit`);
    await approveAll(w, part.id, ['fin']);
    expect(Number((await held()).retentionHeld)).toBe(4500);
    const after = await prisma.contractorBill.findUniqueOrThrow({ where: { id: bill.id } });
    expect(Number(after.paidAmount)).toBe(0); // the RA bill itself is still unpaid
    expect(after.status).toBe('CERTIFIED');

    const over = await payOut([{ contractorBillId: bill.id, amount: '4500.01', retentionRelease: true }]);
    const r = await w.c.ap.post(`${w.P}/r/payments/${over.id}/submit`);
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/exceeds the outstanding 4500\.00/);

    const rest = await payOut([{ contractorBillId: bill.id, amount: '4500', retentionRelease: true }]);
    await w.c.ap.ok.post(`${w.P}/r/payments/${rest.id}/submit`);
    await approveAll(w, rest.id, ['fin']);
    expect(Number((await held()).retentionHeld)).toBe(0);
  });
});

describe('expense payment', () => {
  it('pays an approved expense in full, then in parts, and refuses paying it again', async () => {
    const expense = async (amount: string) => {
      const e = await w.c.ap.ok.post(`${w.P}/r/expenses`, { date: day(0), category: 'SITE_OVERHEAD', costCodeId: w.cc.other.id, payeeName: 'Diesel vendor', description: 'Generator diesel', amountBeforeTax: amount, taxRate: '0' });
      await w.c.ap.ok.post(`${w.P}/r/expenses/${e.id}/submit`);
      await approveAll(w, e.id, ['pm']);
      return e;
    };
    const pay = async (expenseId: string, amount: string) => {
      const p = await w.c.ap.ok.post(`${w.P}/r/payments`, { direction: 'OUT', partyId: w.supplier.id, date: day(0), method: 'BANK_TRANSFER', reference: `EXP-${Math.random().toString(36).slice(2, 7)}`, allocations: [{ expenseId, amount }] });
      const r = await w.c.ap.post(`${w.P}/r/payments/${p.id}/submit`);
      if (r.status === 200) await approveAll(w, p.id, ['fin']);
      return r;
    };
    const full = await expense('1200');
    expect((await pay(full.id, '1200')).status).toBe(200);
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: full.id } })).paymentStatus).toBe('PAID');
    expect((await pay(full.id, '1')).status).toBe(422);

    const parts = await expense('1000');
    await pay(parts.id, '400');
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: parts.id } })).paymentStatus).toBe('PARTIALLY_PAID');
    await pay(parts.id, '600');
    expect((await prisma.expense.findUniqueOrThrow({ where: { id: parts.id } })).paymentStatus).toBe('PAID');
  });
});

describe('TDS on RA bills', () => {
  it('deducts TDS on the work value before GST and lists it in the TDS register', async () => {
    await prisma.party.update({ where: { id: w.sub.id }, data: { pan: 'AAACK1234M' } });
    const sc2 = await w.c.bill.ok.post(`${w.P}/r/subcontracts`, { contractorId: w.sub.id, title: 'Plastering labour', costCodeId: w.cc.subcon.id, startDate: day(-30), endDate: day(200), retentionPct: '0.05', advanceAmount: '0', advanceRecoveryPct: '0', taxRate: '0.18', tdsRate: '0.02', tdsSection: '194C', paymentTermsDays: 30, items: [{ boqItemId: boq.id, description: 'Plaster labour', unit: 'CUM', qty: '100', rate: '1000' }] });
    expect(Number(sc2.tdsRate)).toBe(0.02);
    await w.c.bill.ok.post(`${w.P}/r/subcontracts/${sc2.id}/submit`);
    await approveAll(w, sc2.id, ['pm', 'cc']);
    const m = await w.c.qs.ok.post(`${w.P}/r/measurements`, { type: 'MB', boqItemId: boq.id, contractorId: w.sub.id, subcontractId: sc2.id, measuredOn: day(-2), location: 'Level TDS', nos: '1', length: '50' });
    await w.c.qs.ok.post(`${w.P}/measurements/${m.id}/submit-for-verification`);
    await w.c.se.ok.post(`${w.P}/measurements/${m.id}/verify`, { verifiedQty: '50' });
    await w.c.qs.ok.post(`${w.P}/r/measurements/${m.id}/submit`);
    await approveAll(w, m.id, ['pm']);

    const bill = await w.c.bill.ok.post(`${w.P}/billing/contractor-bills`, { subcontractId: sc2.id, periodFrom: day(-30), periodTo: day(0) });
    expect(Number(bill.currentWorkValue)).toBe(50000);
    expect(Number(bill.tdsAmount)).toBe(1000); // 2 % of 50,000, not of the GST-inclusive amount
    expect(bill.tdsSection).toBe('194C');
    expect(Number(bill.netPayable)).toBe(50000 + 9000 - 2500 - 1000);
    await w.c.bill.ok.post(`${w.P}/billing/contractor-bills/${bill.id}/submit`);
    await approveAll(w, bill.id, ['pm', 'cc']);
    // TDS is not a cost: the actual cost is the work value.
    const ledgerRow = await prisma.costLedgerEntry.findFirst({ where: { sourceId: bill.id, kind: 'ACTUAL' } });
    expect(Number(ledgerRow?.amount)).toBe(50000);

    const r = await w.c.cc.ok.get(`${w.P}/reports/tds-register`);
    const row = r.rows.find((x: any) => x.number === bill.number);
    expect(row).toMatchObject({ pan: 'AAACK1234M', section: '194C' });
    expect(Number(row.tdsAmount)).toBe(1000);
    expect(Number(r.totals.tdsAmount)).toBeGreaterThanOrEqual(1000);
  });
});
