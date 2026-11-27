/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { gstinCheckChar } from '@toprock/shared';
import { app, approveAll, approvedPo, day, PASSWORD, prisma, setupWorld, type World } from './helpers.js';
import { splitAddress } from '../src/services/gst.js';

/** GSTIN with a correct check digit, for test parties. */
const gstin = (state: string, pan: string) => `${state}${pan}1Z${gstinCheckChar(`${state}${pan}1Z`)}`;
const SELLER = gstin('33', 'AAACT0000A');
const CLIENT_TN = gstin('33', 'AAACG1234B');
const SUPPLIER = gstin('33', 'AAACU5555C');

let w: World;
beforeAll(async () => {
  w = await setupWorld();
});

describe('GSTIN on parties', () => {
  it('refuses a GSTIN with a wrong check digit and stores valid ones in upper case', async () => {
    const bad = SUPPLIER.slice(0, 14) + (SUPPLIER[14] === 'A' ? 'B' : 'A');
    const r = await w.c.admin.patch(`/org/r/parties/${w.supplier.id}`, { taxId: bad });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/check digit/);
    expect((await w.c.admin.patch(`/org/r/parties/${w.supplier.id}`, { pan: 'BAD' })).status).toBe(422);
    const ok = await w.c.admin.ok.patch(`/org/r/parties/${w.supplier.id}`, { taxId: SUPPLIER.toLowerCase() });
    expect(ok.taxId).toBe(SUPPLIER);
  });
});

describe('client e-invoice', () => {
  it('lists what is missing, then builds the JSON with CGST + SGST within the state and records the IRN', async () => {
    const boq = await w.c.qs.ok.post(`${w.P}/r/boqItems`, { itemCode: 'G-1', description: 'Plaster', section: 'Finishes', unit: 'SQM', contractQty: '1000', estimatedQty: '1000', unitRate: '500', costCodeId: w.cc.subcon.id });
    const m = await w.c.qs.ok.post(`${w.P}/r/measurements`, { type: 'MB', boqItemId: boq.id, measuredOn: day(-5), location: 'Block G', nos: '1', length: '100' });
    await w.c.qs.ok.post(`${w.P}/measurements/${m.id}/submit-for-verification`);
    await w.c.se.ok.post(`${w.P}/measurements/${m.id}/verify`, { verifiedQty: '100' });
    await w.c.qs.ok.post(`${w.P}/r/measurements/${m.id}/submit`);
    await approveAll(w, m.id, ['pm']);
    const bill = await w.c.bill.ok.post(`${w.P}/billing/client-bills`, { periodFrom: day(-30), periodTo: day(0) });
    const url = `${w.P}/billing/client-bills/${bill.id}/einvoice`;

    let e = await w.c.bill.ok.get(url);
    expect(e.issues.join(' ')).toMatch(/Company GSTIN/);
    expect(e.issues.join(' ')).toMatch(/Client GSTIN/);
    expect(e.issues.join(' ')).toMatch(/Invoice number/);

    await w.c.admin.ok.put('/admin/settings', { settings: { letterhead: { legalName: 'TOPROCK GLOBAL', address: 'No. 18, Arcot Road, Vadapalani, Chennai 600026', phone: '', email: '', gstin: SELLER, website: '' } } });
    await w.c.admin.ok.patch(`/org/r/parties/${w.client.id}`, { taxId: CLIENT_TN, address: '12 Mount Road, Chennai 600002' });
    await w.c.bill.ok.post(`${w.P}/billing/client-bills/${bill.id}/submit`);
    await approveAll(w, bill.id, ['pm', 'cc']);
    await w.c.bill.ok.post(`${w.P}/billing/client-bills/${bill.id}/client-certification`, { certifiedAmount: bill.netAmount, invoiceNo: 'TG/26-27/014', invoiceDate: day(0), dueDate: day(30) });

    e = await w.c.bill.ok.get(url);
    expect(e.issues).toEqual([]);
    expect(e.json.SellerDtls).toMatchObject({ Gstin: SELLER, Stcd: '33', Pin: 600026, Loc: 'Chennai' });
    expect(e.json.BuyerDtls).toMatchObject({ Gstin: CLIENT_TN, Pos: '33', Pin: 600002 });
    expect(e.json.DocDtls.No).toBe('TG/26-27/014');
    const item = e.json.ItemList[0];
    expect(item).toMatchObject({ HsnCd: '9954', IsServc: 'Y', AssAmt: 50000, GstRt: 18, CgstAmt: 4500, SgstAmt: 4500, IgstAmt: 0, TotItemVal: 59000 });
    expect(e.json.ValDtls.TotInvVal).toBe(59000);

    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.bill.email, password: PASSWORD });
    const file = await agent.get(`/api${url}?download=1`).set('X-Requested-With', 'toprock');
    expect(file.headers['content-disposition']).toMatch(/einvoice\.json/);
    expect(JSON.parse(file.text)[0].Version).toBe('1.1');

    expect((await w.c.bill.put(`${w.P}/billing/client-bills/${bill.id}/irn`, { irn: 'short', ackNo: '1', ackDate: day(0) })).status).toBe(422);
    const irn = 'a'.repeat(64);
    const saved = await w.c.bill.ok.put(`${w.P}/billing/client-bills/${bill.id}/irn`, { irn, ackNo: '112410012345678', ackDate: day(0) });
    expect(saved.irn).toBe(irn);
    expect((await w.c.bill.ok.get(url)).irnAckNo).toBe('112410012345678');
  });

  it('splits Indian addresses into line, place and PIN', () => {
    expect(splitAddress('No. 18, Arcot Road, Vadapalani, Chennai - 600026')).toEqual({ addr1: 'No. 18, Arcot Road, Vadapalani', loc: 'Chennai', pin: 600026 });
    expect(splitAddress('').pin).toBeNull();
  });
});

describe('GSTR-2B match', () => {
  it('matches supplier invoices by GSTIN and invoice number and lists credit at risk', async () => {
    await w.c.admin.ok.patch(`/org/r/parties/${w.supplier.id}`, { taxId: SUPPLIER });
    // Two approved supplier invoices against an approved PO.
    const po = await approvedPo(w, { qty: '100', rate: '400' });
    const g = await w.c.proc.ok.post(`${w.P}/r/grns`, { poId: po.id, storeId: w.store.id, receivedDate: day(0), deliveryNoteNo: 'DN-2B', inspectionStatus: 'PASSED', lines: [{ poLineId: po.lines[0].id, receivedQty: '100', acceptedQty: '100', rejectedQty: '0' }] });
    await w.c.proc.ok.post(`${w.P}/r/grns/${g.id}/submit`);
    await approveAll(w, g.id, ['se']);
    const inv = async (invoiceNo: string, qty: string) => {
      const i = await w.c.ap.ok.post(`${w.P}/r/supplierInvoices`, { supplierId: w.supplier.id, invoiceNo, invoiceDate: day(-2), dueDate: day(28), poId: po.id, lines: [{ poLineId: po.lines[0].id, qty, rate: '400', taxRate: '0.18', description: 'Cement', costCodeId: w.cc.material.id }] });
      await w.c.ap.ok.post(`${w.P}/r/supplierInvoices/${i.id}/submit`);
      await approveAll(w, i.id, ['cc', 'fin']);
      return i;
    };
    await inv('SUP/0101', '50'); // in 2B with the same tax → matched
    await inv('SUP/0102', '50'); // not in 2B → credit at risk

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('B2B');
    ws.addRow(['Goods and Services Tax - GSTR-2B']);
    ws.addRow(['GSTIN of supplier', 'Trade/Legal name', 'Invoice details', '', '', '', 'Place of supply', 'Supply Attract Reverse Charge', 'Taxable Value (₹)', 'Tax Amount', '', '', '']);
    ws.addRow(['', '', 'Invoice number', 'Invoice type', 'Invoice Date', 'Invoice Value(₹)', '', '', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)']);
    ws.addRow([SUPPLIER, 'Test Supplier', 'SUP-101', 'Regular', '25-11-2026', 23600, 'Tamil Nadu', 'N', 20000, 0, 1800, 1800, 0]);
    ws.addRow([gstin('33', 'AAACZ9999Z'), 'Someone Else', 'X-1', 'Regular', '20-11-2026', 1180, 'Tamil Nadu', 'N', 1000, 0, 90, 90, 0]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.fin.email, password: PASSWORD });
    const r = await agent.post('/api/gst/gstr2b').set('X-Requested-With', 'toprock').field('from', day(-30)).field('to', day(0)).attach('file', buf, { filename: 'gstr2b.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.portalRows).toBe(2);
    expect(r.body.summary).toMatchObject({ matched: 1, notIn2b: 1, notInBooks: 1, itcAtRisk: 3600 });
    const matched = r.body.results.find((x: any) => x.status === 'MATCHED');
    expect(matched.book.invoiceNo).toBe('SUP/0101'); // "SUP/0101" and "SUP-101" are the same invoice
    expect(await prisma.auditEvent.count({ where: { orgId: w.org.id, entityType: 'gstr2b' } })).toBe(1);
  });
});
