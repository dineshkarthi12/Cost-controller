/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { approveAll, day, prisma, setupWorld, type World } from './helpers.js';

/** RFQ: quotations from several suppliers, comparison (lowest valid quotation), award to a draft PO, once. */
let w: World;
let rfq: any;
let pr: any;
let second: any;
const quotes: Record<string, any> = {};

beforeAll(async () => {
  w = await setupWorld();
  second = await w.c.admin.ok.post('/org/r/parties', { code: `SUP2-${w.tag}`, name: 'Second Supplier', kinds: ['SUPPLIER'] });
  const mr = await w.c.se.ok.post(`${w.P}/r/mrs`, { department: 'Site', requiredBy: day(10), priority: 'MEDIUM', costCodeId: w.cc.material.id, justification: 'Test', lines: [{ materialId: w.cement.id, qty: '200', unit: 'BAG' }] });
  await w.c.se.ok.post(`${w.P}/r/mrs/${mr.id}/submit`);
  await approveAll(w, mr.id, ['pm']);
  const created = await w.c.proc.ok.post(`${w.P}/procurement/pr-from-mr/${mr.id}`, { costCodeId: w.cc.material.id });
  await w.c.proc.ok.post(`${w.P}/r/prs/${created.id}/submit`);
  await approveAll(w, created.id, ['pm']);
  pr = await w.c.proc.ok.get(`${w.P}/r/prs/${created.id}`);
  rfq = await w.c.proc.ok.post(`${w.P}/procurement/rfqs`, { prId: pr.id, title: 'Cement for level 3', dueDate: day(3), supplierIds: [w.supplier.id, second.id] });
});

const quote = (supplierId: string, rate: string, extra: object = {}) =>
  w.c.proc.ok.post(`${w.P}/procurement/rfqs/${rfq.id}/quotations`, { supplierId, quotedAt: day(0), taxRate: '0.18', lines: pr.lines.map((l: any) => ({ prLineId: l.id, rate })), ...extra });

describe('RFQ comparison and award', () => {
  it('marks the lowest technically accepted quotation', async () => {
    quotes.first = await quote(w.supplier.id, '395');
    quotes.cheapButRejected = await quote(second.id, '360', { technicallyAccepted: false, remarks: 'Grade not as specified' });
    const r = await w.c.proc.ok.get(`${w.P}/procurement/rfqs/${rfq.id}`);
    expect(r.status).toBe('EVALUATION');
    expect(r.quotations).toHaveLength(2);
    expect(r.lowestQuotationId).toBe(quotes.first.id); // the cheaper one failed the technical check
    expect(r.suppliers.every((s: any) => s.quoted)).toBe(true);
  });

  it('refuses to award a technically rejected quotation', async () => {
    const r = await w.c.proc.post(`${w.P}/procurement/rfqs/${rfq.id}/award`, { quotationId: quotes.cheapButRejected.id, justification: 'Cheapest' });
    expect(r.status).toBe(422);
  });

  it('awards once, creating a draft PO at the quoted rates', async () => {
    const po = await w.c.proc.ok.post(`${w.P}/procurement/rfqs/${rfq.id}/award`, { quotationId: quotes.first.id, justification: 'Lowest technically accepted' });
    expect(po.status).toBe('DRAFT');
    const full = await w.c.proc.ok.get(`${w.P}/r/purchaseOrders/${po.id}`);
    expect(full.supplierId).toBe(w.supplier.id);
    expect(Number(full.lines[0].rate)).toBe(395);
    expect(Number(full.lines[0].qty)).toBe(200);
    const after = await prisma.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
    expect(after).toMatchObject({ status: 'AWARDED', selectedQuotationId: quotes.first.id });

    // A second award (double click, or a second person) is refused and creates no PO.
    const again = await w.c.proc.post(`${w.P}/procurement/rfqs/${rfq.id}/award`, { quotationId: quotes.first.id, justification: 'Lowest technically accepted' });
    expect(again.status).toBe(409);
    expect(await prisma.purchaseOrder.count({ where: { rfqId: rfq.id } })).toBe(1);
    // Nor can quotations be added after the award.
    const late = await w.c.proc.post(`${w.P}/procurement/rfqs/${rfq.id}/quotations`, { supplierId: second.id, quotedAt: day(0), taxRate: '0.18', lines: pr.lines.map((l: any) => ({ prLineId: l.id, rate: '350' })) });
    expect(late.status).toBe(409);
    expect(await prisma.auditEvent.count({ where: { entityId: rfq.id, action: 'AWARD' } })).toBe(1);
  });
});
