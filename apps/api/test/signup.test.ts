import { readFileSync } from 'node:fs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { getBrand } from '../src/services/brand.js';
import { renderPdf } from '../src/services/pdf.js';
import { app, login, PASSWORD, prisma, setupWorld, type World } from './helpers.js';

const H = { 'X-Requested-With': 'toprock' };
const PNG = readFileSync(new URL('../assets/toprock-logo.png', import.meta.url));

let w: World;
beforeAll(async () => {
  w = await setupWorld();
});

describe('company sign-up', () => {
  it('creates a company on a trial with its administrator signed in, separate from other companies', async () => {
    const agent = request.agent(app);
    const email = `owner-${Date.now()}@newco.example`;
    const r = await agent.post('/api/auth/signup').set(H).send({ companyName: 'Sri Balaji Builders', name: 'Lakshmi R', email, password: 'Strong-Pass-123' });
    expect(r.status).toBe(201);
    expect(r.body.org.code).toMatch(/^SRIBALAJIB/);
    const days = (new Date(r.body.org.trialEndsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);

    const me = await agent.get('/api/auth/me').set(H);
    expect(me.status).toBe(200);
    expect(me.body.org).toMatchObject({ name: 'Sri Balaji Builders', plan: 'TRIAL', logoVersion: null });
    expect(me.body.permissions).toContain('settings.manage');
    expect(me.body.projects).toEqual([]);

    // The new company has its own roles, workflows, units and labour norms, and sees nothing of the others.
    const orgId = r.body.org.id;
    expect(await prisma.role.count({ where: { orgId } })).toBeGreaterThan(10);
    expect(await prisma.workflowDefinition.count({ where: { orgId } })).toBeGreaterThan(10);
    expect(await prisma.labourNorm.count({ where: { orgId } })).toBeGreaterThan(10);
    const users = await agent.get('/api/admin/users').set(H);
    expect(users.status).toBe(200);
    const list = (users.body.items ?? users.body) as Array<{ email: string }>;
    expect(list.map((u) => u.email)).toEqual([email]);
    expect((await agent.get(`/api/projects/${w.project.id}/boq`).set(H)).status).toBeGreaterThanOrEqual(403);
  });

  it('refuses an email that already has an account, and weak passwords', async () => {
    const taken = await request(app).post('/api/auth/signup').set(H).send({ companyName: 'Other Co', name: 'X Y', email: w.users.pm.email.toUpperCase(), password: 'Strong-Pass-123' });
    expect(taken.status).toBe(409);
    const weak = await request(app).post('/api/auth/signup').set(H).send({ companyName: 'Other Co', name: 'X Y', email: 'weak@newco.example', password: 'short' });
    expect(weak.status).toBe(422);
    expect(await prisma.organisation.count({ where: { name: 'Other Co' } })).toBe(0);
  });

  it('gives two companies with the same name different codes', async () => {
    const a = await request(app).post('/api/auth/signup').set(H).send({ companyName: 'Twin Builders', name: 'A A', email: `a-${Date.now()}@twin.example`, password: 'Strong-Pass-123' });
    const b = await request(app).post('/api/auth/signup').set(H).send({ companyName: 'Twin Builders', name: 'B B', email: `b-${Date.now()}@twin.example`, password: 'Strong-Pass-123' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.org.code).not.toBe(b.body.org.code);
  });
});

describe('company logo', () => {
  it('lets an administrator upload a PNG, which members load and PDFs carry', async () => {
    const admin = await login(w.users.admin.email);
    const up = await admin.put('/admin/settings/logo', { data: `data:image/png;base64,${PNG.toString('base64')}` });
    expect(up.status).toBe(200);
    expect(typeof up.body.logoVersion).toBe('number');
    expect((await admin.get('/auth/me')).body.org.logoVersion).toBe(up.body.logoVersion);
    const brand = await getBrand(prisma, w.org.id);
    expect(brand.logo?.equals(PNG)).toBe(true);
    const spec = { title: 'Test', meta: [] as Array<[string, string]>, columns: [{ key: 'a', label: 'A', width: 1 }], rows: [{ a: '1' }] };
    const withLogo = await renderPdf({ ...spec, brand });
    const withName = await renderPdf({ ...spec, brand: { name: brand.name } });
    expect(withLogo.subarray(0, 4).toString()).toBe('%PDF');
    expect(withLogo.length).toBeGreaterThan(withName.length); // the image is embedded
    const pm = await login(w.users.pm.email);
    const pmAgent = request.agent(app);
    await pmAgent.post('/api/auth/login').set(H).send({ email: w.users.pm.email, password: PASSWORD });
    const img = await pmAgent.get('/api/admin/settings/logo').set(H);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    // Only administrators may change it, and only PNG / JPEG is accepted.
    expect((await pm.put('/admin/settings/logo', { data: PNG.toString('base64') })).status).toBe(403);
    expect((await admin.put('/admin/settings/logo', { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') })).status).toBe(422);
    expect((await admin.del('/admin/settings/logo')).body.logoVersion).toBeNull();
  });
});
