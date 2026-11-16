/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { day, prisma, setupWorld, type World } from './helpers.js';

let w: World;
let tender: any;
let W: string;
let project: any;

beforeAll(async () => {
  w = await setupWorld();
  await w.c.admin.ok.put('/admin/settings', { settings: { tenderSubmitNeedsApprovedEstimate: false } });
  tender = await w.c.est.ok.post('/tenders', { name: 'Clinic block', clientName: 'Health Trust', projectType: 'INSTITUTIONAL', builtUpArea: '8000', dueDate: '2099-01-01', estimatorId: w.users.est.id });
  W = `/projects/${tender.workspaceId}`;
  const cc = async (code: string) => (await w.c.est.ok.get(`${W}/lookups/costCodes?q=${code}`))[0].value;
  const sub = await cc('02-100');
  const mat = await cc('03-100');
  const add = (itemCode: string, description: string, section: string, unit: string, qty: string, rate: string, costCodeId: string | null) => w.c.est.ok.post(`${W}/r/boqItems`, { itemCode, description, section, unit, contractQty: qty, unitRate: rate, costCodeId });
  await add('1.01', 'Excavation', 'Substructure', 'Cum', '500', '300', sub);
  await add('1.02', 'PCC 1:4:8', 'Substructure', 'Cum', '40', '5000', sub);
  await add('2.01', 'RCC M25', 'Superstructure', 'Cum', '100', '6500', mat);
  await add('9.01', 'Miscellaneous', 'General', 'LS', '1', '10000', null);
  // direct 1,010,000; contingency 3 %, overhead 8 %, profit 10 % → estimate 1,233,210
  await w.c.est.ok.post(`/tenders/${tender.id}/status`, { status: 'SUBMITTED' });
  await add('9.02', 'Added after submission', 'General', 'LS', '1', '5000', null);
});

describe('won tender → project', () => {
  it('only a won tender, and only by project managers / directors', async () => {
    expect((await w.c.pm.post(`/tenders/${tender.id}/convert`, { code: 'CLINIC' })).status).toBe(422); // still submitted
    await w.c.est.ok.post(`/tenders/${tender.id}/status`, { status: 'WON', outcomeNote: 'L1' });
    expect((await w.c.est.post(`/tenders/${tender.id}/convert`, { code: 'CLINIC' })).status).toBe(403);
  });

  it('previews the contract: submitted estimate, negotiated discount, budget and margin', async () => {
    const p = await w.c.pm.ok.get(`/tenders/${tender.id}/convert-preview?discountPct=0.01`);
    expect(p).toMatchObject({ source: 'estimate v1 (Submitted to client)', quoted: '1233210', items: 4, notInEstimate: ['9.02'], canConvert: true });
    // rates × 1.221 × 0.99: 362.64, 6043.95, 7857.14, 12087.90
    expect(p).toMatchObject({ contractValue: '1220879.90', budget: '1121100.00', margin: '99779.90' });
  });

  it('converts: contract rates on the BOQ, cost rates kept, links off, PM added, budget built', async () => {
    const r = await w.c.pm.ok.post(`/tenders/${tender.id}/convert`, { code: 'CLINIC', name: 'Health Trust clinic block', status: 'PLANNING', startDate: day(10), plannedCompletionDate: day(400), projectManagerId: w.users.pm.id, discountPct: '0.01' });
    expect(r).toMatchObject({ projectId: tender.workspaceId, code: 'CLINIC', contractValue: '1220879.90', inactivated: ['9.02'] });
    expect(r.budget).toMatchObject({ direct: '1010000.00', contingency: '30300.00', overhead: '80800.00', budget: '1121100.00', contractValue: '1220879.90', margin: '99779.90' });
    project = await prisma.project.findUniqueOrThrow({ where: { id: tender.workspaceId } });
    expect(project).toMatchObject({ code: 'CLINIC', name: 'Health Trust clinic block', status: 'PLANNING', projectManagerId: w.users.pm.id });
    expect(project.contractValue.toString()).toBe('1220879.9');
    const items = await prisma.boqItem.findMany({ where: { projectId: project.id }, orderBy: { itemCode: 'asc' } });
    expect(items.map((i) => [i.itemCode, i.unitRate.toString(), i.costRate?.toString() ?? null, i.isActive])).toEqual([
      ['1.01', '362.64', '300', true],
      ['1.02', '6043.95', '5000', true],
      ['2.01', '7857.14', '6500', true],
      ['9.01', '12087.9', '10000', true],
      ['9.02', '5000', null, false],
    ]);
    expect(await prisma.projectMember.count({ where: { projectId: project.id, userId: w.users.pm.id, isActive: true } })).toBe(1);
    const t = await w.c.est.ok.get(`/tenders/${tender.id}`);
    expect(t.convertedAt).not.toBeNull();
    expect(await prisma.notification.count({ where: { userId: w.users.est.id, type: 'TENDER_CONVERTED' } })).toBe(1); // the estimator is told
  });

  it('the budget is by cost code: direct + contingency, overhead on the overhead code, unallocated items flagged', async () => {
    const lines = await prisma.budgetLine.findMany({ where: { projectId: project.id, originalAmount: { gt: 0 } }, include: { costCode: { select: { code: true } } } });
    const m = Object.fromEntries(lines.map((l) => [l.costCode.code, [l.originalAmount.toString(), l.contingencyAmount.toString()]]));
    expect(m).toEqual({ '01-100': ['80800', '0'], '02-100': ['360500', '10500'], '03-100': ['669500', '19500'], UNALLOC: ['10300', '300'] });
    const plan = await w.c.pm.ok.get(`/projects/${project.id}/budget/from-boq`);
    expect(plan.basis).toEqual({ COST_RATE: 4, ANALYSIS: 0, BOQ_RATE: 0 });
    expect(plan.warnings[0]).toContain('1 BOQ item(s) have no cost code');
  });

  it('after conversion the contract BOQ no longer follows the take-off or the rate analysis; no second conversion', async () => {
    const item = await prisma.boqItem.findFirstOrThrow({ where: { projectId: project.id, itemCode: '1.01' } });
    expect((await w.c.est.post(`/projects/${project.id}/takeoff/link`, { boqItemIds: [item.id], qtyFromTakeoff: true })).status).toBe(422);
    expect((await w.c.est.put(`/projects/${project.id}/rate-analysis/${item.id}`, { lines: [], rateFromAnalysis: true })).status).toBe(422);
    expect((await w.c.pm.post(`/tenders/${tender.id}/convert`, { code: 'CLINIC2' })).status).toBe(409);
  });
});

describe('BOQ → budget, one click', () => {
  it('rebuilds the draft budget; refused once baselined', async () => {
    await w.c.admin.ok.post(`/projects/${project.id}/members`, { userId: w.users.cc.id }); // the PM brings in cost control
    const again = await w.c.cc.ok.post(`/projects/${project.id}/budget/from-boq`);
    expect(again.totals.budget).toBe('1121100.00');
    await w.c.pd.ok.post(`/projects/${project.id}/budget/baseline`);
    expect((await w.c.cc.post(`/projects/${project.id}/budget/from-boq`)).status).toBe(409);
    expect((await w.c.cc.ok.get(`/projects/${project.id}/budget/from-boq`)).warnings).toContain('The budget is already baselined: change it with a budget revision instead.');
  });

  it('on a project without cost rates, the rate analysis is the cost and contract rates are flagged', async () => {
    const t2 = await w.c.est.ok.post('/tenders', { name: 'Shed', clientName: 'X', dueDate: '2099-01-01' });
    const P = `/projects/${t2.workspaceId}`;
    const a = await w.c.est.ok.post(`${P}/r/boqItems`, { itemCode: 'A', description: 'With analysis', unit: 'Nos', contractQty: '10', unitRate: '150' });
    await w.c.est.ok.post(`${P}/r/boqItems`, { itemCode: 'B', description: 'Typed rate', unit: 'Nos', contractQty: '2', unitRate: '500' });
    await w.c.est.ok.put(`${P}/rate-analysis/${a.id}`, { lines: [{ component: 'LABOUR', description: 'x', coefficient: '1', rateSource: 'MANUAL', rate: '100' }] });
    expect((await w.c.est.get(`${P}/budget/from-boq`)).status).toBe(403); // budgets are not the estimator's
    const plan = await w.c.admin.ok.get(`${P}/budget/from-boq`);
    expect(plan.basis).toEqual({ COST_RATE: 0, ANALYSIS: 1, BOQ_RATE: 1 });
    expect(plan.totals.direct).toBe('2000.00'); // 10 × 100 (analysis) + 2 × 500 (a tender's BOQ rate is a cost rate)
    expect(plan.warnings.some((x: string) => x.includes('contract (selling) rate'))).toBe(false);
  });
});
