import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { app, prisma, setupWorld, type World } from './helpers.js';

const H = { 'X-Requested-With': 'toprock' };
let w: World;
let operator: ReturnType<typeof request.agent>;
const signups: Array<{ id: string; email: string }> = [];

async function signup(name: string) {
  const email = `owner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@${name.toLowerCase().replace(/\W/g, '')}.example`;
  const r = await request(app).post('/api/auth/signup').set(H).send({ companyName: name, name: `${name} Owner`, email, phone: '+91 90000 00000', password: 'Strong-Pass-123' });
  expect(r.status).toBe(201);
  signups.push({ id: r.body.org.id, email });
  return { id: r.body.org.id as string, email };
}

beforeAll(async () => {
  w = await setupWorld();
  config.platformAdminEmails.push(w.users.admin.email.toLowerCase());
  operator = request.agent(app);
  await operator.post('/api/auth/login').set(H).send({ email: w.users.admin.email, password: 'Test-Password-1!' });
});
afterAll(() => {
  config.platformAdminEmails.splice(0);
});

describe('platform console', () => {
  it('is invisible to everyone who does not run the service, including company Super Admins', async () => {
    const owner = request.agent(app);
    const co = await signup('Curious Co');
    await owner.post('/api/auth/login').set(H).send({ email: co.email, password: 'Strong-Pass-123' });
    expect((await owner.get('/api/platform/overview').set(H)).status).toBe(404);
    expect((await owner.get('/api/auth/me').set(H)).body.platformAdmin).toBe(false);
    expect((await operator.get('/api/auth/me').set(H)).body.platformAdmin).toBe(true);
  });

  it('lists companies with plan, status and usage, and filters them', async () => {
    const a = await signup('Alpha Builders');
    await prisma.organisation.update({ where: { id: a.id }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
    const list = await operator.get('/api/platform/companies?q=alpha').set(H);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ name: 'Alpha Builders', plan: 'TRIAL', status: 'TRIAL_ENDED', users: 1, liveProjects: 0 });
    const ended = await operator.get('/api/platform/companies?status=TRIAL_ENDED').set(H);
    expect(ended.body.items.some((c: { id: string }) => c.id === a.id)).toBe(true);
    const ov = await operator.get('/api/platform/overview').set(H);
    expect(ov.body.companies).toBeGreaterThanOrEqual(3);
    expect(ov.body.trialEnded).toBeGreaterThanOrEqual(1);
    expect(ov.body.signups30).toBeGreaterThanOrEqual(2);
  });

  it('shows a company: its administrators to contact, counts and history, but no business records', async () => {
    const b = await signup('Beta Interiors');
    const d = await operator.get(`/api/platform/companies/${b.id}`).set(H);
    expect(d.status).toBe(200);
    expect(d.body.admins).toEqual([expect.objectContaining({ email: b.email, phone: '+91 90000 00000' })]);
    expect(d.body.usersByStatus).toEqual({ ACTIVE: 1 });
    expect(d.body.history[0].action).toBe('SIGNUP');
    expect(JSON.stringify(Object.keys(d.body))).not.toMatch(/boq|budget|invoice"|ledger/i);
  });

  it('extends a trial, sets a plan by hand, and writes who did it to the company audit trail', async () => {
    const c = await signup('Gamma Projects');
    await prisma.organisation.update({ where: { id: c.id }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
    const later = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const t = await operator.post(`/api/platform/companies/${c.id}/plan`).set(H).send({ plan: 'TRIAL', until: later });
    expect(t.status).toBe(200);
    expect(t.body.status).toBe('TRIAL');
    expect((await operator.post(`/api/platform/companies/${c.id}/plan`).set(H).send({ plan: 'GROWTH' })).status).toBe(422);
    const g = await operator.post(`/api/platform/companies/${c.id}/plan`).set(H).send({ plan: 'GROWTH', until: later, cycle: 'YEARLY' });
    expect(g.body).toMatchObject({ plan: 'GROWTH', billingCycle: 'YEARLY', status: 'ACTIVE' });
    expect(g.body.monthlyValue).toBeCloseTo(79990 / 12);
    const e = await operator.post(`/api/platform/companies/${c.id}/plan`).set(H).send({ plan: 'ENTERPRISE' });
    expect(e.body.status).toBe('UNLIMITED');
    expect(e.body.history.filter((h: { action: string }) => h.action === 'PLATFORM_PLAN_SET')[0].summary).toContain(`by ${w.users.admin.email}`);
  });

  it('suspends a company: its people are signed out and cannot sign in until it is reactivated', async () => {
    const s = await signup('Delta Constructions');
    const owner = request.agent(app);
    await owner.post('/api/auth/login').set(H).send({ email: s.email, password: 'Strong-Pass-123' });
    expect((await owner.get('/api/auth/me').set(H)).status).toBe(200);
    expect((await operator.post(`/api/platform/companies/${s.id}/suspend`).set(H).send({ reason: 'x' })).status).toBe(422);
    const sus = await operator.post(`/api/platform/companies/${s.id}/suspend`).set(H).send({ reason: 'Payment dispute' });
    expect(sus.body).toMatchObject({ status: 'SUSPENDED', suspendedReason: 'Payment dispute' });
    expect((await owner.get('/api/auth/me').set(H)).status).toBe(401);
    const login = await request(app).post('/api/auth/login').set(H).send({ email: s.email, password: 'Strong-Pass-123' });
    expect(login.status).toBe(403);
    expect(login.body.error.message).toMatch(/suspended/);
    expect((await operator.post(`/api/platform/companies/${w.org.id}/suspend`).set(H).send({ reason: 'Testing myself' })).status).toBe(409);
    await operator.post(`/api/platform/companies/${s.id}/reactivate`).set(H);
    expect((await request(app).post('/api/auth/login').set(H).send({ email: s.email, password: 'Strong-Pass-123' })).status).toBe(200);
  });
});
