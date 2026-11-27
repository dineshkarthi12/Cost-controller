/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, approveAll, day, PASSWORD, setupWorld, type World } from './helpers.js';
import { bestMatch, parseBankDate, readStatement } from '../src/services/bankRecon.js';

let w: World;
let fin: ReturnType<typeof request.agent>;
beforeAll(async () => {
  w = await setupWorld();
  fin = request.agent(app);
  await fin.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.fin.email, password: PASSWORD });
});

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;

describe('statement reading', () => {
  it('reads Indian bank date formats and finds the header row', async () => {
    expect(parseBankDate('26/11/26')).toBe('2026-11-26');
    expect(parseBankDate('26-Nov-2026')).toBe('2026-11-26');
    expect(parseBankDate('05 Dec 2026')).toBe('2026-12-05');
    expect(parseBankDate('Opening balance')).toBeNull();
    const csv = 'Account statement\nCustomer: TOPROCK\n\nDate,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance\n26/11/26,"NEFT-UTR123-SUPPLIER, CHENNAI",UTR123,26/11/26,"11,800.00",,"5,00,000.00"\n27/11/26,OPENING BALANCE,,,,,\n';
    const lines = await readStatement(Buffer.from(csv), 'hdfc.csv');
    expect(lines).toEqual([{ row: 5, date: '2026-11-26', description: 'NEFT-UTR123-SUPPLIER, CHENNAI', reference: 'UTR123', debit: 11800, credit: 0, balance: 500000 }]);
  });
  it('matches by reference, else only a single same-amount candidate within a week', () => {
    const pays = [
      { id: 'a', direction: 'OUT', date: '2026-11-25', amount: 1000, reference: 'UTR777' },
      { id: 'b', direction: 'OUT', date: '2026-11-25', amount: 1000, reference: 'UTR888' },
      { id: 'c', direction: 'IN', date: '2026-11-20', amount: 5000, reference: null },
    ];
    expect(bestMatch({ date: '2026-11-26', description: 'NEFT UTR888 X', reference: null, debit: 1000, credit: 0 }, pays)?.id).toBe('b');
    expect(bestMatch({ date: '2026-11-26', description: 'NEFT', reference: null, debit: 1000, credit: 0 }, pays)).toBeNull(); // two candidates: left for a person
    expect(bestMatch({ date: '2026-11-26', description: 'RTGS', reference: null, debit: 0, credit: 5000 }, pays)?.id).toBe('c');
    expect(bestMatch({ date: '2026-12-26', description: 'RTGS', reference: null, debit: 0, credit: 5000 }, pays)).toBeNull(); // too far apart
  });
});

describe('bank reconciliation', () => {
  it('uploads a statement, matches payments automatically, skips lines already uploaded and allows manual matching', async () => {
    // Two approved expenses paid by bank, one receipt-less line in the bank.
    const pay = async (amount: string, reference: string) => {
      const e = await w.c.ap.ok.post(`${w.P}/r/expenses`, { date: day(-3), category: 'SITE_OVERHEAD', costCodeId: w.cc.other.id, payeeName: 'Vendor', description: 'Bank recon test', amountBeforeTax: amount, taxRate: '0' });
      await w.c.ap.ok.post(`${w.P}/r/expenses/${e.id}/submit`);
      await approveAll(w, e.id, ['pm']);
      const p = await w.c.ap.ok.post(`${w.P}/r/payments`, { direction: 'OUT', partyId: w.supplier.id, date: day(-2), method: 'BANK_TRANSFER', reference, allocations: [{ expenseId: e.id, amount }] });
      await w.c.ap.ok.post(`${w.P}/r/payments/${p.id}/submit`);
      await approveAll(w, p.id, ['fin']);
      return p;
    };
    const p1 = await pay('12500', 'UTR-RECON-1');
    const p2 = await pay('7300', 'CHQ 004512');

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Statement');
    ws.addRow(['ICICI Bank — current account statement']);
    ws.addRow(['Transaction Date', 'Value Date', 'Description', 'Cheque No', 'Debit', 'Credit', 'Balance']);
    ws.addRow([dmy(day(-1)), dmy(day(-1)), 'NEFT/UTRRECON1/TEST SUPPLIER', '', 12500, '', 987500]);
    ws.addRow([dmy(day(-1)), dmy(day(-1)), 'CLG CHQ PAID', '004512', 7300, '', 980200]);
    ws.addRow([dmy(day(0)), dmy(day(0)), 'BANK CHARGES', '', 118, '', 980082]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const up = (b: Buffer) => fin.post('/api/bank/statements').set('X-Requested-With', 'toprock').field('account', 'HDFC CA 1234').attach('file', b, { filename: 'icici.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    let r = await up(buf);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ read: 3, added: 3, duplicates: 0, matched: 2 });
    r = await up(buf); // the same statement again
    expect(r.body).toMatchObject({ added: 0, duplicates: 3, matched: 0 });

    const rec = (await fin.get('/api/bank/reconciliation?account=HDFC%20CA%201234').set('X-Requested-With', 'toprock')).body;
    expect(rec.summary).toMatchObject({ lines: 3, matched: 2, unmatchedLines: 1, unmatchedDebits: '118.00', closingBalance: '980082.00' });
    expect(rec.lines.find((l: any) => l.payment?.id === p1.id).matchMethod).toBe('AUTO');
    expect(rec.lines.find((l: any) => l.payment?.id === p2.id)).toBeTruthy();
    expect(rec.openPayments.map((p: any) => p.id)).not.toContain(p1.id);

    // Manual matching checks direction and amount, and one payment can match one line only.
    const charges = rec.lines.find((l: any) => l.description === 'BANK CHARGES');
    let m = await fin.post(`/api/bank/lines/${charges.id}/match`).set('X-Requested-With', 'toprock').send({ paymentId: p1.id });
    expect(m.status).toBe(409);
    const line1 = rec.lines.find((l: any) => l.payment?.id === p1.id);
    await fin.post(`/api/bank/lines/${line1.id}/unmatch`).set('X-Requested-With', 'toprock').expect(200);
    m = await fin.post(`/api/bank/lines/${charges.id}/match`).set('X-Requested-With', 'toprock').send({ paymentId: p1.id });
    expect(m.status).toBe(422);
    expect(m.body.error.message).toMatch(/Amounts differ/);
    m = await fin.post(`/api/bank/lines/${line1.id}/match`).set('X-Requested-With', 'toprock').send({ paymentId: p1.id });
    expect(m.status).toBe(200);
    expect(m.body.matchMethod).toBe('MANUAL');

    const accounts = (await fin.get('/api/bank/accounts').set('X-Requested-With', 'toprock')).body;
    expect(accounts[0]).toMatchObject({ account: 'HDFC CA 1234', lines: 3 });
  });

  it('needs payable.manage to upload', async () => {
    const r = await w.c.se.post('/bank/statements', {});
    expect(r.status).toBe(403);
  });
});
