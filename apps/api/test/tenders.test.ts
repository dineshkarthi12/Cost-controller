/* eslint-disable @typescript-eslint/no-explicit-any */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { nextRevision } from '@toprock/shared';
import { app, day, PASSWORD, prisma, setupWorld, type World } from './helpers.js';
import { tenderReminders } from '../src/routes/tenders.js';

let w: World;
let est: ReturnType<typeof request.agent>;
beforeAll(async () => {
  w = await setupWorld();
  // These tests cover the register itself; estimate approval before submission is in submission.test.ts.
  await w.c.admin.ok.put('/admin/settings', { settings: { tenderSubmitNeedsApprovedEstimate: false } });
  est = request.agent(app);
  await est.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.est.email, password: PASSWORD });
});

const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const uploadDoc = (tenderId: string, fields: Record<string, string>, content = pdf('drawing')) => {
  let r = est.post(`/api/tenders/${tenderId}/documents`).set('X-Requested-With', 'toprock');
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', content, { filename: `${fields.title}.pdf`, contentType: 'application/pdf' });
};

let tender: any;

describe('tender register', () => {
  it('only tender managers register tenders; site staff cannot even see the register', async () => {
    expect((await w.c.se.get('/tenders')).status).toBe(403);
    expect((await w.c.qs.get('/tenders')).status).toBe(200); // QS can view
    expect((await w.c.qs.post('/tenders', { name: 'X', clientName: 'Y', dueDate: day(10) })).status).toBe(403);
    expect((await w.c.cc.post('/tenders', { name: 'No client', dueDate: day(10) })).status).toBe(422);
  });

  it('registers a tender with an estimate workspace the estimator can open', async () => {
    tender = await w.c.cc.ok.post('/tenders', { name: 'Ponram Residency — Block A', clientId: w.client.id, location: 'Vadapalani, Chennai', projectType: 'RESIDENTIAL', builtUpArea: '48500', dueDate: day(2), dueTime: '15:00', estimatorId: w.users.est.id });
    expect(tender).toMatchObject({ number: 'TND-0001', status: 'PREPARING', clientLabel: 'Test Client', daysLeft: 2, dueAlert: 'DUE_SOON', builtUpArea: '48500' });
    const ws = await prisma.project.findUniqueOrThrow({ where: { id: tender.workspaceId } });
    expect(ws).toMatchObject({ status: 'TENDER', code: 'TND-0001', name: 'Ponram Residency — Block A' });
    expect(await prisma.costCode.count({ where: { projectId: ws.id } })).toBe(5); // standard cost codes for the estimate
    // The estimator is a member, is told, and can build the BOQ in the workspace.
    expect(await prisma.projectMember.count({ where: { projectId: ws.id, userId: w.users.est.id, isActive: true } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: w.users.est.id, type: 'TENDER_ASSIGNED' } })).toBe(1);
    const boq = await est.post(`/api/projects/${ws.id}/r/boqItems`).set('X-Requested-With', 'toprock').send({ itemCode: '1.01', description: 'PCC 1:4:8', unit: 'Cum', contractQty: '120', unitRate: '5200' });
    expect(boq.status).toBe(201);
    const detail = await w.c.cc.ok.get(`/tenders/${tender.id}`);
    // Default markups: contingency 3 % + overhead 8 % on direct, profit 10 % on cost → × 1.221
    expect(detail).toMatchObject({ boqValue: '624000.00', estimateValue: '761904.00', workspaceStats: { boqItems: 1, bomItems: 0 }, nextStatuses: ['SUBMITTED', 'CANCELLED'] });
  });

  it('a tender workspace cannot be turned into a live project from the project screen', async () => {
    expect((await w.c.admin.patch(`/projects/${tender.workspaceId}`, { status: 'ACTIVE' })).status).toBe(409);
    expect((await w.c.admin.patch(`/projects/${w.project.id}`, { status: 'TENDER' })).status).toBe(422);
    // Other fields of the workspace can still be edited, and it is not a live project in the portfolio.
    expect((await w.c.admin.patch(`/projects/${tender.workspaceId}`, { description: 'Estimate for Block A' })).status).toBe(200);
    const portfolio = await w.c.admin.ok.get('/portfolio');
    expect(portfolio.map((p: any) => p.id)).toContain(w.project.id);
    expect(portfolio.map((p: any) => p.id)).not.toContain(tender.workspaceId);
  });

  it('lists with filters and a summary', async () => {
    await w.c.cc.ok.post('/tenders', { name: 'Warehouse at Sriperumbudur', clientName: 'New Logistics Pvt Ltd', projectType: 'INDUSTRIAL', dueDate: day(20) });
    const late = await w.c.cc.ok.post('/tenders', { name: 'School annexe', clientName: 'Trust', dueDate: day(-1) });
    expect(late.dueAlert).toBe('OVERDUE');
    const all = await w.c.qs.ok.get('/tenders');
    expect(all.items.map((t: any) => t.number)).toEqual(['TND-0003', 'TND-0001', 'TND-0002']); // by due date
    expect(all.summary).toMatchObject({ preparing: 3, dueThisWeek: 1, overdue: 1, winRate: null });
    expect(all.canManage).toBe(false);
    expect((await w.c.qs.ok.get('/tenders?due=week')).items).toHaveLength(1);
    expect((await w.c.qs.ok.get('/tenders?q=logistics')).items[0].clientLabel).toBe('New Logistics Pvt Ltd');
    expect((await est.get('/api/tenders?estimatorId=me')).body.items.map((t: any) => t.id)).toEqual([tender.id]);
  });
});

describe('tender documents with revisions', () => {
  it('numbers revisions R0, R1… per document and keeps the old ones', async () => {
    const r0 = await uploadDoc(tender.id, { category: 'DRAWING', docNo: 'A-101', title: 'Ground floor plan' });
    expect(r0.status).toBe(201);
    expect(r0.body).toMatchObject({ revision: 'R0', isCurrent: true });
    await uploadDoc(tender.id, { category: 'CLIENT_BOQ', title: 'Client BOQ' });
    const r1 = await uploadDoc(tender.id, { category: 'DRAWING', docNo: 'a-101', title: 'Ground floor plan (revised)' }, pdf('rev1'));
    expect(r1.body).toMatchObject({ revision: 'R1', isCurrent: true });
    expect((await uploadDoc(tender.id, { category: 'DRAWING', docNo: 'A-101', title: 'x', revision: 'R1' })).status).toBe(409);
    const d = await w.c.cc.ok.get(`/tenders/${tender.id}`);
    const a101 = d.documents.filter((x: any) => x.docKey === 'A-101');
    expect(a101.map((x: any) => [x.revision, x.isCurrent])).toEqual([['R1', true], ['R0', false]]);
    expect(d.documentCount).toBe(2); // current documents
    // Viewers download through the tender, even without access to the workspace project.
    const file = await w.c.qs.get(`/tenders/${tender.id}/documents/${r0.body.id}/file`);
    expect(file.status).toBe(200);
    // Removing the wrong upload brings the previous revision back.
    expect((await est.delete(`/api/tenders/${tender.id}/documents/${r1.body.id}`).set('X-Requested-With', 'toprock')).status).toBe(200);
    const after = await w.c.cc.ok.get(`/tenders/${tender.id}`);
    expect(after.documents.find((x: any) => x.id === r0.body.id).isCurrent).toBe(true);
  });

  it('refuses files that are not documents', async () => {
    const r = await est.post(`/api/tenders/${tender.id}/documents`).set('X-Requested-With', 'toprock').field('category', 'OTHER').field('title', 'Script').attach('file', Buffer.from('#!/bin/sh\nrm -rf /'), { filename: 'x.sh', contentType: 'application/x-sh' });
    expect(r.status).toBe(422);
  });

  it('revision labels continue the style already used', () => {
    expect(nextRevision([])).toBe('R0');
    expect(nextRevision(['R0', 'R1'])).toBe('R2');
    expect(nextRevision(['A'])).toBe('B');
    expect(nextRevision(['P09'])).toBe('P10');
  });
});

describe('due-date reminders', () => {
  it('reminds the estimator and the registrar daily from 3 days before, once per day', async () => {
    await tenderReminders();
    await tenderReminders();
    const n = await prisma.notification.findMany({ where: { entityType: 'tender', entityId: tender.id, type: 'TENDER_DUE' } });
    expect(new Set(n.map((x) => x.userId))).toEqual(new Set([w.users.est.id, w.users.cc.id]));
    expect(n).toHaveLength(2);
    expect(n[0].title).toContain('is due in 2 days');
    const far = await prisma.tender.findFirstOrThrow({ where: { orgId: w.org.id, number: 'TND-0002' } });
    expect(await prisma.notification.count({ where: { entityId: far.id } })).toBe(0);
    const late = await prisma.tender.findFirstOrThrow({ where: { orgId: w.org.id, number: 'TND-0003' } });
    expect(await prisma.notification.count({ where: { entityId: late.id, type: 'TENDER_OVERDUE' } })).toBe(1);
  });
});

describe('status: submitted → won / lost', () => {
  it('submits at the estimate value unless a quoted value is given, and keeps the estimate as a version', async () => {
    expect((await w.c.cc.post(`/tenders/${tender.id}/status`, { status: 'WON' })).status).toBe(422); // must be submitted first
    const s = await w.c.cc.ok.post(`/tenders/${tender.id}/status`, { status: 'SUBMITTED' });
    expect(s).toMatchObject({ status: 'SUBMITTED', submittedValue: '761904', dueAlert: null });
    const versions = await prisma.estimateVersion.findMany({ where: { projectId: tender.workspaceId } });
    expect(versions).toEqual([expect.objectContaining({ versionNo: 1, label: 'Submitted to client', grandTotal: expect.anything() })]);
    expect(versions[0].grandTotal.toString()).toBe('761904');
    expect(s.submittedAt).toBeTruthy();
    // No more reminders once submitted.
    const before = await prisma.notification.count({ where: { entityId: tender.id, type: 'TENDER_DUE' } });
    await prisma.notification.deleteMany({ where: { entityId: tender.id, type: 'TENDER_DUE' } });
    await tenderReminders();
    expect(await prisma.notification.count({ where: { entityId: tender.id, type: 'TENDER_DUE' } })).toBe(0);
    expect(before).toBe(2);
  });

  it('a lost tender needs a reason; a decided tender is read-only until reopened', async () => {
    expect((await w.c.cc.post(`/tenders/${tender.id}/status`, { status: 'LOST' })).status).toBe(422);
    await w.c.cc.ok.post(`/tenders/${tender.id}/status`, { status: 'LOST', outcomeNote: 'L1 was 4 % lower (ABC Builders)' });
    expect((await w.c.cc.patch(`/tenders/${tender.id}`, { name: 'Changed' })).status).toBe(422);
    await w.c.cc.ok.post(`/tenders/${tender.id}/status`, { status: 'SUBMITTED' });
    const won = await w.c.cc.ok.post(`/tenders/${tender.id}/status`, { status: 'WON', outcomeNote: 'Negotiated 1 % discount' });
    expect(won.status).toBe('WON');
    const list = await w.c.cc.ok.get('/tenders');
    expect(list.summary).toMatchObject({ won: 1, lost: 0, winRate: 100, wonValue: '761904.00' });
  });

  it('the estimator is told about status changes and every step is in the history', async () => {
    expect(await prisma.notification.count({ where: { userId: w.users.est.id, type: 'TENDER_STATUS', entityId: tender.id } })).toBe(4);
    const d = await w.c.cc.ok.get(`/tenders/${tender.id}`);
    expect(d.history.map((h: any) => h.action)).toEqual(expect.arrayContaining(['CREATE', 'STATUS', 'DOCUMENT_ADDED', 'DOCUMENT_REMOVED']));
  });
});
