/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, approvedPo, PASSWORD, prisma, setupWorld, type World } from './helpers.js';
import { setLabourSheetClientForTests } from '../src/services/labourSheetAi.js';

let w: World;
let store: request.Agent;
let po: any;
beforeAll(async () => {
  w = await setupWorld();
  po = await approvedPo(w, { qty: '200', rate: '380' });
  store = request.agent(app);
  await store.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.proc.email, password: PASSWORD });
});
afterEach(() => setLabourSheetClientForTests(null));

const fake = (json: unknown, seen?: (p: any) => void) =>
  setLabourSheetClientForTests(async (params) => {
    seen?.(params);
    return { id: 'msg_test', type: 'message', role: 'assistant', model: params.model, content: [{ type: 'text', text: JSON.stringify(json) }], stop_reason: 'end_turn' } as any;
  });
const challan = (over: Record<string, unknown> = {}) => ({ supplier: 'Test Supplier Pvt Ltd', challanNo: 'DC-4471', date: '2026-11-20', vehicleNo: 'TN 09 AB 1234', poNumber: null, items: [{ description: 'OPC 53 Grade Cement 50 kg', qty: 150, unit: 'Bags' }], unreadable: [], ...over });
const send = (poId?: string) => {
  const r = store.post(`/api${w.P}/procurement/grn/read-challan`).set('X-Requested-With', 'toprock').attach('photo', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { filename: 'dc.jpg', contentType: 'image/jpeg' });
  return poId ? r.field('poId', poId) : r;
};

describe('delivery challan photo → GRN', () => {
  it('says whether the reader is set up, and refuses users who cannot receive goods', async () => {
    expect(await w.c.proc.ok.get(`${w.P}/procurement/grn/challan-reader`)).toEqual({ configured: false });
    const se = request.agent(app);
    await se.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.se.email, password: PASSWORD });
    fake(challan());
    const r = await se.post(`/api${w.P}/procurement/grn/read-challan`).set('X-Requested-With', 'toprock').attach('photo', Buffer.from([0xff, 0xd8, 0xff]), { filename: 'dc.jpg', contentType: 'image/jpeg' });
    expect(r.status).toBe(403);
  });

  it('reads the challan, finds the PO by its number and fills the line with the challan quantity; saves nothing', async () => {
    let sent: any;
    fake(challan({ poNumber: po.number }), (p) => (sent = p));
    const before = await prisma.grn.count();
    const r = await send();
    expect(r.status).toBe(200);
    expect(r.body.challan).toMatchObject({ challanNo: 'DC-4471', vehicleNo: 'TN 09 AB 1234' });
    expect(r.body.po).toMatchObject({ id: po.id, number: po.number, supplier: 'Test Supplier' });
    expect(r.body.lines).toEqual([expect.objectContaining({ poLineId: po.lines[0].id, qty: '150', pendingQty: '200' })]);
    expect(r.body.lines[0].note).toBeUndefined();
    expect(r.body.unmatched).toEqual([]);
    expect(await prisma.grn.count()).toBe(before);
    expect(sent.messages[0].content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg' } });
    expect(await prisma.auditEvent.count({ where: { projectId: w.project.id, action: 'CHALLAN_READ' } })).toBe(1);
  });

  it('without a PO number, matches by supplier; flags more than pending and a unit it cannot convert', async () => {
    fake(challan({ items: [{ description: 'Cement', qty: 250, unit: 'Bags' }] }));
    const r = await send();
    expect(r.body.po?.id).toBe(po.id);
    expect(r.body.lines[0]).toMatchObject({ qty: '250', note: expect.stringMatching(/More than still pending/) });
    fake(challan({ items: [{ description: 'Cement', qty: 10, unit: 'MT' }] }));
    const t = await send();
    expect(t.body.lines[0]).toMatchObject({ qty: null, note: expect.stringMatching(/differs from the PO unit BAG/) });
  });

  it('when the PO is not certain, lists the open POs; choosing one matches the same reading again', async () => {
    const po2 = await approvedPo(w, { qty: '50', rate: '390' }); // a second open PO of cement from the same supplier
    const ch = challan({ supplier: 'Unknown Traders', items: [{ description: 'Cement', qty: 100, unit: 'Bags' }, { description: 'River sand', qty: 3, unit: 'Unit' }] });
    fake(ch);
    const r = await send();
    expect(r.body.po).toBeNull();
    expect(r.body.lines).toEqual([]);
    expect(r.body.candidates.map((c: any) => c.id)).toEqual(expect.arrayContaining([po.id, po2.id]));
    expect(r.body.notes.join(' ')).toMatch(/choose it/);
    setLabourSheetClientForTests(async () => {
      throw new Error('must not read the photo again');
    });
    const m = await w.c.proc.ok.post(`${w.P}/procurement/grn/match-challan`, { challan: r.body.challan, poId: po.id });
    expect(m.po.id).toBe(po.id);
    expect(m.lines).toEqual([expect.objectContaining({ poLineId: po.lines[0].id, qty: '100' })]);
    expect(m.unmatched.map((i: any) => i.description)).toEqual(['River sand']);
    expect((await w.c.proc.post(`${w.P}/procurement/grn/match-challan`, { challan: r.body.challan, poId: 'nope' })).status).toBe(404);
  });

  it('a GRN saved from the challan works as usual', async () => {
    fake(challan({ poNumber: po.number }));
    const r = await send();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const grn = await w.c.proc.ok.post(`${w.P}/r/grns`, { poId: po.id, storeId: w.store.id, receivedDate: '2026-11-20', deliveryNoteNo: r.body.challan.challanNo, vehicleNo: r.body.challan.vehicleNo, inspectionStatus: 'NOT_REQUIRED', lines: r.body.lines.map((l: any) => ({ poLineId: l.poLineId, receivedQty: l.qty, acceptedQty: l.qty, rejectedQty: '0' })) });
    expect(grn).toMatchObject({ deliveryNoteNo: 'DC-4471', vehicleNo: 'TN 09 AB 1234' });
    const full = await w.c.proc.ok.get(`${w.P}/r/grns/${grn.id}`);
    expect(full.lines.map((l: any) => [l.poLineId, l.receivedQty])).toEqual([[po.lines[0].id, '150']]);
  });
});
