/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, approveAll, PASSWORD, prisma, setupWorld, type World } from './helpers.js';

let w: World;
let tender: any;
let E: string;
let v1: any;
let v2: any;

const download = async (who: 'est' | 'qs', path: string) => {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users[who].email, password: PASSWORD });
  return agent.get(`/api${path}`).set('X-Requested-With', 'toprock').buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
};

beforeAll(async () => {
  w = await setupWorld();
  await w.c.admin.ok.put('/admin/settings', { settings: { letterhead: { legalName: 'Test Builders Pvt Ltd', address: '12 Anna Salai, Chennai 600002', phone: '+91 44 4000 0000', email: 'tenders@test.example', gstin: '33AAAAA0000A1Z5', website: '' } } });
  tender = await w.c.est.ok.post('/tenders', { name: 'Clinic block', clientName: 'Health Trust', projectType: 'INSTITUTIONAL', builtUpArea: '8000', dueDate: '2099-01-01', estimatorId: w.users.est.id });
  const W = `/projects/${tender.workspaceId}`;
  E = `${W}/estimate`;
  await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '1.01', section: 'Substructure', description: 'Excavation', unit: 'Cum', contractQty: '500', unitRate: '300' }); // 150000
  await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '1.02', section: 'Substructure', description: 'PCC 1:4:8', unit: 'Cum', contractQty: '40', unitRate: '5000' }); // 200000
  await w.c.est.ok.post(`${W}/r/boqItems`, { itemCode: '2.01', section: 'Superstructure', description: 'RCC M25', unit: 'Cum', contractQty: '100', unitRate: '6500' }); // 650000
  // direct 1,000,000 × 1.11 × 1.10 = 1,221,000
});

describe('estimate approval: estimator → estimation head → project director', () => {
  it('a tender with a BOQ cannot be submitted before its estimate is approved', async () => {
    const r = await w.c.est.post(`/tenders/${tender.id}/status`, { status: 'SUBMITTED' });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toContain('not approved');
    const d = await w.c.est.ok.get(`/tenders/${tender.id}`);
    expect(d.estimateApproval).toMatchObject({ needsApproval: true, latestVersion: null, approvedVersion: null });
  });

  it('refuses to send a version for approval when nobody holds the first approver role', async () => {
    v1 = await w.c.est.ok.post(`${E}/versions`, { label: 'For approval' });
    expect(v1).toMatchObject({ versionNo: 1, status: 'DRAFT', grandTotal: '1221000' });
    await prisma.user.update({ where: { id: w.users.eh.id }, data: { status: 'INACTIVE' } });
    const r = await w.c.est.post(`${E}/versions/${v1.id}/submit`, {});
    expect(r.status).toBe(422);
    expect(r.body.error.message).toContain('estimation head');
    await prisma.user.update({ where: { id: w.users.eh.id }, data: { status: 'ACTIVE' } });
  });

  it('goes to the estimation head, then the project director', async () => {
    await w.c.est.ok.post(`${E}/versions/${v1.id}/submit`, { comment: 'Please review before Friday' });
    expect((await prisma.estimateVersion.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe('SUBMITTED');
    expect(await prisma.notification.count({ where: { userId: w.users.eh.id, type: 'APPROVAL_PENDING', entityId: v1.id } })).toBe(1);
    // The estimator cannot approve their own estimate; a QS is not an approver.
    const own = await w.c.est.get(`${E}/versions/${v1.id}/approvals`);
    expect(own.body).toMatchObject({ canDecide: false, mySubmission: true });
    const eh = await w.c.eh.ok.get(`${E}/versions/${v1.id}/approvals`);
    expect(eh.canDecide).toBe(true);
    await approveAll(w, v1.id, ['eh']);
    expect((await prisma.estimateVersion.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe('SUBMITTED'); // still with the PD
    await approveAll(w, v1.id, ['pd']);
    const done = await prisma.estimateVersion.findUniqueOrThrow({ where: { id: v1.id } });
    expect(done.status).toBe('APPROVED');
    expect(done.approvedAt).not.toBeNull();
    expect(await prisma.notification.count({ where: { userId: w.users.est.id, type: 'ESTIMATE_APPROVED' } })).toBe(1);
    const hist = await w.c.est.ok.get(`${E}/versions/${v1.id}/approvals`);
    expect(hist.history[0].actions.map((a: any) => a.action)).toEqual(['SUBMIT', 'APPROVE', 'APPROVE']);
  });

  it('one version waits for approval at a time; a returned version goes back to the estimator', async () => {
    await w.c.est.ok.patch(`/projects/${tender.workspaceId}/r/boqItems/${(await prisma.boqItem.findFirstOrThrow({ where: { projectId: tender.workspaceId, itemCode: '2.01' } })).id}`, { contractQty: '110' });
    v2 = await w.c.est.ok.post(`${E}/versions`, { label: 'Revised RCC qty' });
    await w.c.est.ok.post(`${E}/versions/${v2.id}/submit`, {});
    const v3 = await w.c.est.ok.post(`${E}/versions`, {});
    expect((await w.c.est.post(`${E}/versions/${v3.id}/submit`, {})).status).toBe(422);
    const inbox: any[] = await w.c.eh.ok.get('/approvals/inbox');
    const r = inbox.find((x) => x.entityId === v2.id);
    expect((await w.c.eh.post(`/approvals/${r.id}/return`, {})).status).toBe(422); // a comment is required
    await w.c.eh.ok.post(`/approvals/${r.id}/return`, { comment: 'Check the RCC quantity against drawing S-201 R2' });
    expect((await prisma.estimateVersion.findUniqueOrThrow({ where: { id: v2.id } })).status).toBe('RETURNED');
    const list = await w.c.est.ok.get(E);
    expect(list.versions.map((v: any) => [v.versionNo, v.status])).toEqual([[3, 'DRAFT'], [2, 'RETURNED'], [1, 'APPROVED']]);
  });

  it('the tender is submitted at the approved version', async () => {
    const d = await w.c.est.ok.get(`/tenders/${tender.id}`);
    expect(d.estimateApproval.approvedVersion).toMatchObject({ versionNo: 1, status: 'APPROVED' });
    const s = await w.c.est.ok.post(`/tenders/${tender.id}/status`, { status: 'SUBMITTED' });
    expect(s).toMatchObject({ status: 'SUBMITTED', submittedValue: '1221000', submittedVersion: { versionNo: 1 } });
    expect(await prisma.estimateVersion.count({ where: { projectId: tender.workspaceId } })).toBe(3); // no extra version
  });

  it('organisations can switch the rule off (other settings are kept)', async () => {
    await w.c.admin.ok.put('/admin/settings', { settings: { tenderSubmitNeedsApprovedEstimate: false } });
    const t2 = await w.c.est.ok.post('/tenders', { name: 'Quick quote', clientName: 'X', dueDate: '2099-01-01' });
    await w.c.est.ok.post(`/projects/${t2.workspaceId}/r/boqItems`, { itemCode: '1', description: 'Item', unit: 'Nos', contractQty: '1', unitRate: '1000' });
    const s = await w.c.est.ok.post(`/tenders/${t2.id}/status`, { status: 'SUBMITTED' });
    expect(s.submittedVersion).toMatchObject({ versionNo: 1, label: 'Submitted to client' });
    await w.c.admin.ok.put('/admin/settings', { settings: { tenderSubmitNeedsApprovedEstimate: true } });
    const st = await w.c.admin.ok.get('/admin/settings');
    expect(st.settings.letterhead.legalName).toBe('Test Builders Pvt Ltd'); // a partial update does not reset the rest
  });
});

describe('client BOQ', () => {
  const rowsOf = async (buf: Buffer) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const out: unknown[][] = [];
    // Merged cells repeat their value in every cell of the range: keep one.
    wb.getWorksheet('BOQ')!.eachRow((r) => out.push((r.values as unknown[]).slice(1).filter((v, i, a) => i === 0 || v !== a[i - 1] || typeof v === 'number')));
    return out;
  };

  it('priced Excel from the approved version: markups spread over the rates, sections, total in words, letterhead', async () => {
    const r = await download('est', `${E}/client-boq?format=xlsx&priced=1`);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain(`${tender.number}-BOQ-priced.xlsx`);
    expect(decodeURIComponent(r.headers['x-boq-source'])).toBe('Estimate v1 (For approval), approved');
    const rows = await rowsOf(r.body);
    const text = rows.map((x) => x.filter((v) => v !== null && v !== undefined).join('|'));
    expect(text[0]).toBe('Test Builders Pvt Ltd');
    expect(text).toContain('12 Anna Salai, Chennai 600002');
    expect(text).toContain('GSTIN: 33AAAAA0000A1Z5');
    expect(text).toContain('BILL OF QUANTITIES (PRICED)');
    // factor 1.221: 300 → 366.30, 5000 → 6105, 6500 → 7936.50 (v1: RCC 100 cum)
    expect(text).toContain('1|1.01|Excavation|Cum|500|366.3|183150');
    expect(text).toContain('3|2.01|RCC M25|Cum|100|7936.5|793650');
    expect(text).toContain('Total — Substructure|427350');
    expect(text).toContain('GRAND TOTAL (excluding GST)|1221000');
    expect(text).toContain('Rupees Twelve Lakh Twenty One Thousand Only');
    expect(text.some((t) => t.startsWith('Draft'))).toBe(false);
  });

  it('blank BOQ for bidders: no rates or amounts', async () => {
    const r = await download('est', `${E}/client-boq?format=xlsx&priced=0`);
    const text = (await rowsOf(r.body)).map((x) => x.filter((v) => v !== null && v !== undefined).join('|'));
    expect(text).toContain('BILL OF QUANTITIES');
    expect(text).toContain('1|1.01|Excavation|Cum|500');
    expect(text.some((t) => t.includes('GRAND TOTAL'))).toBe(false);
  });

  it('PDF, and the current (unapproved) estimate marked as a draft', async () => {
    const pdf = await download('est', `${E}/client-boq?format=pdf&priced=1`);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const cur = await download('est', `${E}/client-boq?format=xlsx&priced=1&source=current`);
    expect(decodeURIComponent(cur.headers['x-boq-source'])).toBe('Current estimate (not approved)');
    const text = (await rowsOf(cur.body)).map((x) => x.filter((v) => v !== null && v !== undefined).join('|'));
    expect(text).toContain('Draft: Current estimate (not approved)');
    expect(text).toContain('GRAND TOTAL (excluding GST)|1300365'); // RCC now 110 cum: 1,065,000 × 1.221
  });
});
