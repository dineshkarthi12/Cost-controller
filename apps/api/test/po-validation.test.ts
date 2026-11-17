/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { approveAll, day, PO_CHAIN, prisma, setupWorld, type World } from './helpers.js';
import { bootstrapOrganisation, upgradePoWorkflow } from '../src/services/bootstrap.js';

let w: World;
beforeAll(async () => {
  w = await setupWorld();
});

/** MR → approved PR for `prQty` bags, then a submitted PO ordering `poQty` of it. */
async function submittedPo(prQty: string, poQty: string) {
  const { c, P } = w;
  const mr = await c.se.ok.post(`${P}/r/mrs`, { department: 'Site', requiredBy: day(10), priority: 'MEDIUM', costCodeId: w.cc.material.id, justification: 'Test', lines: [{ materialId: w.cement.id, qty: prQty, unit: 'BAG' }] });
  await c.se.ok.post(`${P}/r/mrs/${mr.id}/submit`);
  await approveAll(w, mr.id, ['pm']);
  const pr = await c.proc.ok.post(`${P}/procurement/pr-from-mr/${mr.id}`, { costCodeId: w.cc.material.id });
  await c.proc.ok.post(`${P}/r/prs/${pr.id}/submit`);
  await approveAll(w, pr.id, ['pm']);
  const po = await poFor(pr.id, poQty);
  return { mr, pr, po };
}

async function poFor(prId: string, qty: string) {
  const { c, P } = w;
  const po = await c.proc.ok.post(`${P}/procurement/po-from-pr/${prId}`, { supplierId: w.supplier.id });
  const full = await c.proc.ok.get(`${P}/r/purchaseOrders/${po.id}`);
  await c.proc.ok.patch(`${P}/r/purchaseOrders/${po.id}`, { orderDate: day(0), lines: full.lines.map((l: any) => ({ materialId: l.materialId, description: l.description, qty, unit: l.unit, rate: '400', discountPct: '0', taxRate: '0.18', costCodeId: l.costCodeId, prLineId: l.prLineId })) });
  await c.proc.ok.post(`${P}/r/purchaseOrders/${po.id}/submit`);
  return po;
}

const queue = async (who: keyof World['c'], scope = '') => (await w.c[who].ok.get(`/approvals/po-validation${scope ? `?scope=${scope}` : ''}`)) as any[];
const detail = async (who: keyof World['c'], poId: string) => w.c[who].ok.get(`${w.P}/procurement/po/${poId}/validation`);

describe('PO validation (procurement manager → QS → management)', () => {
  it('every PO goes through procurement manager, QS validation and management, whatever its value', async () => {
    const def = await prisma.workflowDefinition.findFirstOrThrow({ where: { orgId: w.org.id, projectId: null, docType: 'PO' }, include: { steps: { orderBy: { stepNo: 'asc' } } } });
    expect(def.steps.map((s) => [s.name, s.approverRoleCode, s.minAmount])).toEqual([
      ['Procurement manager approval', 'PROCUREMENT_MANAGER', null],
      ['QS validation', 'QUANTITY_SURVEYOR', null],
      ['Management approval', 'PROJECT_DIRECTOR', null],
    ]);
  });

  it('moves an organisation still on the previous default PO chain, and leaves a changed one alone', async () => {
    const org = await bootstrapOrganisation(prisma, { code: `OLDPO${Date.now().toString(36)}`.toUpperCase(), name: 'Old PO chain' });
    const def = await prisma.workflowDefinition.findFirstOrThrow({ where: { orgId: org.id, projectId: null, docType: 'PO' } });
    await prisma.workflowStep.deleteMany({ where: { definitionId: def.id } });
    await prisma.workflowStep.createMany({
      data: [
        { definitionId: def.id, stepNo: 1, name: 'Project manager approval', approverRoleCode: 'PROJECT_MANAGER', slaHours: 24 },
        { definitionId: def.id, stepNo: 2, name: 'Cost control review', approverRoleCode: 'COST_CONTROL_LEAD', minAmount: '1000000', slaHours: 24 },
        { definitionId: def.id, stepNo: 3, name: 'Project director approval', approverRoleCode: 'PROJECT_DIRECTOR', minAmount: '10000000', slaHours: 48 },
      ],
    });
    expect(await upgradePoWorkflow(prisma, org.id)).toBe(true);
    const steps = await prisma.workflowStep.findMany({ where: { definitionId: def.id }, orderBy: { stepNo: 'asc' } });
    expect(steps.map((s) => s.approverRoleCode)).toEqual(['PROCUREMENT_MANAGER', 'QUANTITY_SURVEYOR', 'PROJECT_DIRECTOR']);
    // Already on the new chain, or changed by an administrator: nothing happens.
    expect(await upgradePoWorkflow(prisma, org.id)).toBe(false);
    await prisma.workflowStep.update({ where: { id: steps[1].id }, data: { name: 'Cost control review', approverRoleCode: 'COST_CONTROL_LEAD' } });
    expect(await upgradePoWorkflow(prisma, org.id)).toBe(false);
  });

  it('QS sees the PO only once the procurement manager approved it, checks each line against the approved PR and validates it', async () => {
    const { po, pr } = await submittedPo('50', '50');
    expect((await queue('qs')).find((r) => r.poId === po.id)).toBeUndefined();
    const all = (await queue('qs', 'all')).find((r) => r.poId === po.id);
    expect(all).toMatchObject({ stepName: 'Procurement manager approval', stage: 'Procurement', atQsStep: false, canAct: false });
    // The QS cannot act for the procurement manager.
    const early = await w.c.qs.post(`/approvals/${all.requestId}/approve`, { comment: 'ok' });
    expect(early.status).toBe(403);

    await approveAll(w, po.id, ['procm']);
    const row = (await queue('qs')).find((r) => r.poId === po.id);
    expect(row).toMatchObject({ number: po.number, supplierName: 'Test Supplier', stepName: 'QS validation', atQsStep: true, canAct: true, attention: 0, counts: { MATCH: 1 } });
    expect((await queue('pm')).find((r) => r.poId === po.id)).toMatchObject({ canAct: false });

    const d = await detail('qs', po.id);
    expect(d.stages.map((s: any) => [s.label, s.state])).toEqual([
      ['Raised', 'done'],
      ['Procurement', 'done'],
      ['QS', 'current'],
      ['Management', 'waiting'],
    ]);
    expect(d.request).toMatchObject({ atQsStep: true, canAct: true });
    expect(d.lines[0]).toMatchObject({ status: 'MATCH', approvedQty: '50', mrQty: '50', poQty: '50', pr: { id: pr.id } });
    expect(d.value).toMatchObject({ ordered: '20000.00', received: '0.00', invoiced: '0.00' });
    expect(d.split[0]).toMatchObject({ qty: '50', received: '0', balance: '50' });

    await approveAll(w, po.id, ['qs']);
    expect((await queue('qs')).find((r) => r.poId === po.id)).toBeUndefined();
    expect((await detail('pd', po.id)).request).toMatchObject({ currentStepName: 'Management approval', canAct: true });
    await approveAll(w, po.id, ['pd']);
    const after = await detail('qs', po.id);
    expect(after.po.status).toBe('APPROVED');
    expect(after.stages.every((s: any) => s.state === 'done')).toBe(true);
  });

  it('a PO ordering more than approved needs the QS to say why, or is sent back with what is wrong', async () => {
    const { po } = await submittedPo('40', '48');
    await approveAll(w, po.id, ['procm']);
    const d = await detail('qs', po.id);
    expect(d.lines[0]).toMatchObject({ status: 'MORE', balanceQty: '40', poQty: '48' });
    expect(d.attention).toBe(1);

    const r = await w.c.qs.post(`/approvals/${d.request.id}/approve`, {});
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toMatch(/Say why/);

    const back = await w.c.qs.post(`/approvals/${d.request.id}/return`, { comment: 'Only 40 bags approved on the MR — reduce line 1' });
    expect(back.status).toBe(200);
    const returned = await detail('proc', po.id);
    expect(returned.po.status).toBe('RETURNED');
    expect(returned.request.sentBack).toMatchObject({ action: 'RETURN', comment: 'Only 40 bags approved on the MR — reduce line 1' });
    expect(returned.stages.find((s: any) => s.label === 'QS')).toMatchObject({ state: 'returned' });
  });

  it('a PR split across two POs: the second PO is checked against what is left', async () => {
    const { pr, po } = await submittedPo('100', '60');
    await approveAll(w, po.id, PO_CHAIN);
    const second = await poFor(pr.id, '40');
    await approveAll(w, second.id, ['procm']);
    const d = await detail('qs', second.id);
    expect(d.lines[0]).toMatchObject({ status: 'MATCH', approvedQty: '100', otherPoQty: '60', balanceQty: '40', otherPos: [po.number] });
    const third = await poFor(pr.id, '10');
    const t = await detail('qs', third.id);
    expect(t.lines[0]).toMatchObject({ status: 'MORE', otherPoQty: '100', balanceQty: '0' });
  });

  it('the QS validation permission does not let the QS approve other procurement steps or close POs', async () => {
    const { po } = await submittedPo('10', '10');
    await approveAll(w, po.id, PO_CHAIN);
    const r = await w.c.qs.post(`${w.P}/procurement/po/${po.id}/close`, { reason: 'Not needed any more' });
    expect(r.status).toBe(403);
  });
});

describe('PO validation menu on an organisation set up earlier', () => {
  it('is shown even when the organisation saved its visible modules before the page existed', async () => {
    const w2 = await setupWorld();
    const org = await prisma.organisation.findUniqueOrThrow({ where: { id: w2.org.id } });
    const s = org.settings as any;
    await prisma.organisation.update({ where: { id: org.id }, data: { settings: { ...s, visibleModules: (s.visibleModules ?? []).filter((k: string) => k !== 'povalidation'), modulesOffered: [] } } });
    const me = await w2.c.qs.ok.get('/auth/me');
    expect(me.visibleModules).toContain('povalidation');
    expect(me.menuModules).toContain('povalidation');
  });
});
