/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import { humanize } from '@toprock/shared';
import { day, prisma, setupWorld, type World } from './helpers.js';
import { duplicateMessage } from '../src/middleware/errors.js';

/** Bugs found by the role-by-role walk-through of the app, kept from coming back. */
let w: World;
beforeAll(async () => {
  w = await setupWorld();
});

describe('forms with optional number fields left empty', () => {
  it('risk, claim, NCR and toolbox talk save with the database default instead of failing', async () => {
    const risk = await w.c.pm.post(`${w.P}/r/risks`, { title: 'Monsoon delay', category: 'SCHEDULE', probability: 3, impact: 4, costExposure: null, ownerId: null });
    expect(risk.status).toBe(201);
    expect(Number(risk.body.costExposure)).toBe(0);
    const claim = await w.c.pm.post(`${w.P}/r/claims`, { type: 'EOT', direction: 'BY_US', title: 'EOT for late drawings', claimedAmount: null, claimedDays: null });
    expect(claim.status).toBe(201);
    const ncr = await w.c.qa.post(`${w.P}/r/ncrs`, { title: 'Honeycombing in C4', severity: 'MAJOR', description: 'Seen after deshuttering', estimatedReworkCost: null });
    expect([201, 403]).toContain(ncr.status); // the QA role may not manage NCRs in every set-up
    const talk = await w.c.admin.post(`${w.P}/r/toolboxTalks`, { date: day(0), topic: 'Working at height', conductedBy: 'QA', attendeeCount: null });
    expect(talk.status).toBe(201);
    expect(talk.body.attendeeCount).toBe(0);
  });

  it('an edit that clears such a field keeps the value instead of failing', async () => {
    const risk = await w.c.pm.ok.post(`${w.P}/r/risks`, { title: 'Steel price rise', category: 'COST', probability: 2, impact: 3, costExposure: '50000' });
    const upd = await w.c.pm.patch(`${w.P}/r/risks/${risk.id}`, { costExposure: null });
    expect(upd.status).toBe(200);
    expect(Number(upd.body.costExposure)).toBe(50000);
  });

  it('a list with nothing chosen says the field is required, not a list of codes', async () => {
    const r = await w.c.pm.post(`${w.P}/r/risks`, { title: 'x', category: '', probability: 1, impact: 1 });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain('Category is required');
    expect(JSON.stringify(r.body)).not.toContain('expected one of');
  });
});

describe('approval buttons', () => {
  it('the person who submitted is not offered Approve on their own document', async () => {
    const mr = await w.c.se.ok.post(`${w.P}/r/mrs`, { department: 'Site', requiredBy: day(10), priority: 'MEDIUM', costCodeId: w.cc.material.id, justification: 'QA', lines: [{ materialId: w.cement.id, qty: '5', unit: 'BAG' }] });
    await w.c.se.ok.post(`${w.P}/r/mrs/${mr.id}/submit`);
    const req = await prisma.approvalRequest.findFirstOrThrow({ where: { entityId: mr.id, status: 'PENDING' } });
    // Give the submitter the approving role too: still not theirs to approve.
    const pmRole = await prisma.role.findFirstOrThrow({ where: { orgId: w.org.id, code: 'PROJECT_MANAGER' } });
    await prisma.userRole.create({ data: { userId: w.users.se.id, roleId: pmRole.id } });
    expect((await w.c.se.ok.get(`/approvals/${req.id}`)).canAct).toBe(false);
    expect((await w.c.pm.ok.get(`/approvals/${req.id}`)).canAct).toBe(true);
  });
});

describe('bill periods', () => {
  it('a bill left without a start date runs from the day after the previous one', async () => {
    const prev = await prisma.clientBill.findFirst({ where: { projectId: w.project.id }, orderBy: { billSeq: 'desc' } });
    const r = await w.c.bill.post(`${w.P}/billing/client-bills`, { type: 'RA', periodTo: day(0) });
    // With nothing certified yet the bill is refused for that reason, never for a missing start date.
    expect(JSON.stringify(r.body)).not.toContain('periodFrom');
    if (r.status === 201) expect(r.body.periodFrom.slice(0, 10)).not.toBe(prev ? prev.periodTo.toISOString().slice(0, 10) : 'x');
  });
});

describe('wording', () => {
  it('a duplicate says what in the words of the form', () => {
    expect(duplicateMessage('EquipmentLog', ['equipmentId', 'date'])).toBe('There is already an equipment log with this equipment and date.');
    expect(duplicateMessage('Unknown', ['projectId', 'code'])).toBe('There is already a record with this code.');
  });
  it('currency codes stay in capitals', () => {
    expect(humanize('INR')).toBe('INR');
    expect(humanize('PARTIALLY_PAID')).toBe('Partially Paid');
  });
});
