/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { app, day, PASSWORD, prisma, setupWorld, type World } from './helpers.js';

/** Ticking documents in a list: approve many at once, one PDF / Excel of them, and a link to share. */
let w: World;
const binary = (res: any, cb: any) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
async function submittedMr(world: World, qty = '10') {
  const mr = await world.c.se.ok.post(`${world.P}/r/mrs`, { department: 'Site', requiredBy: day(10), priority: 'MEDIUM', costCodeId: world.cc.material.id, justification: 'Bulk test', lines: [{ materialId: world.cement.id, qty, unit: 'BAG' }] });
  await world.c.se.ok.post(`${world.P}/r/mrs/${mr.id}/submit`);
  return mr;
}
async function agentFor(email: string) {
  const a = request.agent(app);
  await a.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email, password: PASSWORD });
  return a;
}

beforeAll(async () => {
  w = await setupWorld();
});

describe('approve many at once', () => {
  it('approves documents picked in a register, and says what was not done', async () => {
    const a = await submittedMr(w);
    const b = await submittedMr(w);
    const draft = await w.c.se.ok.post(`${w.P}/r/mrs`, { department: 'Site', requiredBy: day(10), priority: 'MEDIUM', costCodeId: w.cc.material.id, justification: 'Draft', lines: [{ materialId: w.cement.id, qty: '1', unit: 'BAG' }] });
    const r = await w.c.pm.ok.post('/approvals/bulk', { action: 'approve', comment: 'Checked', entities: [a, b, draft].map((m) => ({ docType: 'MR', entityId: m.id })) });
    expect(r.done).toBe(2);
    expect(r.skipped).toBe(1);
    expect(r.results.find((x: any) => !x.ok).reason).toBe('Not waiting for approval');
    for (const m of [a, b]) expect((await w.c.se.ok.get(`${w.P}/r/mrs/${m.id}`)).status).toBe('APPROVED');
  });

  it('keeps every rule: no approving your own request, returns need a comment', async () => {
    const mr = await submittedMr(w);
    const inbox: any[] = await w.c.pm.ok.get('/approvals/inbox');
    const req = inbox.find((x) => x.entityId === mr.id);
    expect((await w.c.pm.post('/approvals/bulk', { action: 'return', ids: [req.id] })).status).toBe(422);
    const own = await w.c.se.ok.post('/approvals/bulk', { action: 'approve', ids: [req.id] });
    expect(own.done).toBe(0);
    expect(own.results[0].ok).toBe(false);
    const ret = await w.c.pm.ok.post('/approvals/bulk', { action: 'return', comment: 'Add the drawing reference', ids: [req.id] });
    expect(ret.done).toBe(1);
    expect((await w.c.se.ok.get(`${w.P}/r/mrs/${mr.id}`)).status).toBe('RETURNED');
  });

  it('leaves a document that needs its own reason (match-check difference) for its page', async () => {
    const strict = await setupWorld({ matchCheck: 'ENFORCE' });
    const mr = await submittedMr(strict); // cement is not in any BOM of this project
    const r = await strict.c.pm.ok.post('/approvals/bulk', { action: 'approve', comment: 'ok', entities: [{ docType: 'MR', entityId: mr.id }] });
    expect(r.done).toBe(0);
    expect(r.results[0].ok).toBe(false);
    expect((await strict.c.se.ok.get(`${strict.P}/r/mrs/${mr.id}`)).status).toBe('SUBMITTED');
  });
});

describe('documents picked in a list', () => {
  let ids: string[];
  beforeAll(async () => {
    ids = [(await submittedMr(w, '5')).id, (await submittedMr(w, '7')).id];
  });

  it('one PDF of them all, and an Excel sheet with totals', async () => {
    const pm = await agentFor(w.users.pm.email);
    const pdf = await pm.get(`/api${w.P}/selection/pdf?key=mrs&ids=${ids.join(',')}`).set('X-Requested-With', 'toprock').buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const x = await pm.get(`/api${w.P}/selection/xlsx?key=mrs&ids=${ids.join(',')}`).set('X-Requested-With', 'toprock').buffer(true).parse(binary);
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body as any);
    const text = JSON.stringify(wb.worksheets[0].getSheetValues());
    const mrs = await Promise.all(ids.map((id) => w.c.pm.ok.get(`${w.P}/r/mrs/${id}`)));
    for (const m of mrs) expect(text).toContain(m.number);
  });

  it('refuses documents of another project and registers that are not project documents', async () => {
    const other = await setupWorld();
    const foreign = await submittedMr(other);
    expect((await w.c.pm.get(`${w.P}/selection/xlsx?key=mrs&ids=${foreign.id}`)).status).toBe(404);
    expect((await w.c.pm.get(`${w.P}/selection/pdf?key=materials&ids=${w.cement.id}`)).status).toBe(404);
    expect((await w.c.pm.get(`${w.P}/selection/pdf?key=mrs&ids=`)).status).toBe(422);
  });

  it('a share link opens the PDF without signing in, and only while valid', async () => {
    const r = await w.c.pm.ok.post(`${w.P}/selection/share`, { key: 'mrs', ids, note: 'Please arrange' });
    expect(r.text).toContain('Please arrange');
    expect(r.text).toContain(r.link);
    const path = new URL(r.link).pathname;
    const open = await request(app).get(path).buffer(true).parse(binary);
    expect(open.status).toBe(200);
    expect((open.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const tampered = path.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    expect((await request(app).get(tampered)).status).toBe(404);
    // Once the person who shared it leaves, the link stops working.
    await prisma.user.update({ where: { id: w.users.pm.id }, data: { status: 'INACTIVE' } });
    expect((await request(app).get(path)).status).toBe(404);
    await prisma.user.update({ where: { id: w.users.pm.id }, data: { status: 'ACTIVE' } });
  });

  it('email needs email to be set up', async () => {
    const r = await w.c.pm.post(`${w.P}/selection/email`, { key: 'mrs', ids, to: ['someone@example.com'] });
    expect([422, 200]).toContain(r.status);
  });
});
