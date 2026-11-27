/* eslint-disable @typescript-eslint/no-explicit-any */
import request from 'supertest';
import { XMLParser } from 'fast-xml-parser';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, approveAll, day, PASSWORD, setupWorld, type World } from './helpers.js';
import { balanced, vouchersXml } from '../src/services/tally.js';

let w: World;
beforeAll(async () => {
  w = await setupWorld();
});

const parse = (xml: string) => new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' }).parse(xml);
const asList = <T,>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

describe('Tally XML', () => {
  it('writes debits as negative deemed-positive lines and refuses unbalanced vouchers', () => {
    const xml = vouchersXml([{ remoteId: 'toprock-x1', type: 'Payment', date: '2026-11-26', number: 'PAY-1', partyLedger: 'Sree & Sons', narration: 'Test <payment>', lines: [{ ledger: 'Sree & Sons', amount: '1000' }, { ledger: 'Bank', amount: '-1000' }] }], 'TOPROCK GLOBAL');
    const v = parse(xml).ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE.VOUCHER;
    expect(v['@REMOTEID']).toBe('toprock-x1');
    expect(v.DATE).toBe(20261126);
    expect(v.NARRATION).toBe('Test <payment>');
    const [party, bank] = v['ALLLEDGERENTRIES.LIST'];
    expect(party).toMatchObject({ LEDGERNAME: 'Sree & Sons', ISDEEMEDPOSITIVE: 'Yes', AMOUNT: -1000 });
    expect(bank).toMatchObject({ LEDGERNAME: 'Bank', ISDEEMEDPOSITIVE: 'No', AMOUNT: 1000 });
    expect(() => balanced({ remoteId: 'x', type: 'Journal', date: '2026-11-26', number: 'J-1', narration: '', lines: [{ ledger: 'A', amount: '10' }, { ledger: 'B', amount: '-9' }] })).toThrow(/does not balance/);
  });
});

describe('Tally export', () => {
  it('exports approved expenses and payments of the period as balanced vouchers', async () => {
    const e = await w.c.ap.ok.post(`${w.P}/r/expenses`, { date: day(0), category: 'SITE_OVERHEAD', costCodeId: w.cc.other.id, payeeId: w.supplier.id, description: 'Generator diesel', amountBeforeTax: '10000', taxRate: '0.18' });
    await w.c.ap.ok.post(`${w.P}/r/expenses/${e.id}/submit`);
    await approveAll(w, e.id, ['pm']);
    const p = await w.c.ap.ok.post(`${w.P}/r/payments`, { direction: 'OUT', partyId: w.supplier.id, date: day(0), method: 'BANK_TRANSFER', reference: 'UTR-TALLY-1', allocations: [{ expenseId: e.id, amount: '11800' }] });
    await w.c.ap.ok.post(`${w.P}/r/payments/${p.id}/submit`);
    await approveAll(w, p.id, ['fin']);
    // A draft expense is not exported.
    await w.c.ap.ok.post(`${w.P}/r/expenses`, { date: day(0), category: 'TRANSPORT', costCodeId: w.cc.other.id, payeeName: 'Local lorry', description: 'Draft only', amountBeforeTax: '500', taxRate: '0' });

    const q = `from=${day(-1)}&to=${day(1)}`;
    const preview = await w.c.fin.ok.get(`${w.P}/accounting/tally/preview?${q}`);
    expect(preview.vouchers).toBe(2);
    expect(preview.byType.map((t: any) => t.type).sort()).toEqual(['Journal', 'Payment']);

    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.fin.email, password: PASSWORD });
    const r = await agent.get(`/api${w.P}/accounting/tally?${q}`).set('X-Requested-With', 'toprock');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/xml/);
    expect(r.headers['content-disposition']).toMatch(/tally-vouchers/);
    const msgs = asList(parse(r.text).ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE);
    const vouchers = msgs.map((m: any) => m.VOUCHER);
    const journal = vouchers.find((v: any) => v['@VCHTYPE'] === 'Journal');
    const lines = asList(journal['ALLLEDGERENTRIES.LIST']);
    expect(lines.map((l: any) => l.LEDGERNAME)).toEqual(['Site Expenses - Site Overhead', 'Input GST', 'Test Supplier']);
    expect(lines.reduce((s: number, l: any) => s + Number(l.AMOUNT), 0)).toBeCloseTo(0, 6);
    const payment = vouchers.find((v: any) => v['@VCHTYPE'] === 'Payment');
    expect(payment.REFERENCE).toBe('UTR-TALLY-1');
    expect(asList(payment['ALLLEDGERENTRIES.LIST']).map((l: any) => [l.LEDGERNAME, Number(l.AMOUNT)])).toEqual([['Test Supplier', -11800], ['Bank Account', 11800]]);

    // Ledger names follow Settings.
    await w.c.admin.ok.put('/admin/settings', { settings: { tallyLedgers: { bank: 'HDFC Current A/c', company: 'TOPROCK GLOBAL' } } });
    const r2 = await agent.get(`/api${w.P}/accounting/tally?${q}&kinds=payment`).set('X-Requested-With', 'toprock');
    const env = parse(r2.text).ENVELOPE;
    expect(env.BODY.IMPORTDATA.REQUESTDESC.STATICVARIABLES.SVCURRENTCOMPANY).toBe('TOPROCK GLOBAL');
    expect(r2.text).toContain('HDFC Current A/c');

    const masters = await agent.get(`/api${w.P}/accounting/tally/masters?${q}`).set('X-Requested-With', 'toprock');
    const ledger = asList(parse(masters.text).ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE)[0].LEDGER;
    expect(ledger).toMatchObject({ '@NAME': 'Test Supplier', PARENT: 'Sundry Creditors' });
  });

  it('is limited to people who see payables', async () => {
    expect((await w.c.se.get(`${w.P}/accounting/tally?from=${day(-1)}&to=${day(1)}`)).status).toBe(403);
    expect((await w.c.fin.get(`${w.P}/accounting/tally?from=${day(1)}&to=${day(-1)}`)).status).toBe(422);
  });
});
