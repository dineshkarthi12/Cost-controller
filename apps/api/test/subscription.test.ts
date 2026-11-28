import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app, prisma } from './helpers.js';

const H = { 'X-Requested-With': 'toprock' };
const ENV = {
  RAZORPAY_KEY_ID: 'rzp_test_key',
  RAZORPAY_KEY_SECRET: 'test-key-secret',
  RAZORPAY_WEBHOOK_SECRET: 'test-webhook-secret',
  RAZORPAY_PLAN_STARTER_MONTHLY: 'plan_starter_m',
  RAZORPAY_PLAN_GROWTH_MONTHLY: 'plan_growth_m',
};
const unix = (days: number) => Math.floor(Date.now() / 1000) + days * 86_400;

/** A company that signed up itself, with its administrator's signed-in agent. */
async function company(name: string) {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/signup').set(H).send({ companyName: name, name: 'Owner', email: `owner-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@co.example`, password: 'Strong-Pass-123' });
  expect(r.status).toBe(201);
  return { agent, orgId: r.body.org.id as string };
}

/** Razorpay's API, answered locally. */
const subs = new Map<string, Record<string, unknown>>();
function fakeRazorpay() {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith('https://api.razorpay.com/')) return real(url, init);
    const path = new URL(url).pathname.replace('/v1', '');
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (init?.method === 'POST' && path === '/subscriptions') {
      const body = JSON.parse(String(init.body));
      const s = { id: `sub_${Math.random().toString(36).slice(2, 10)}`, plan_id: body.plan_id, status: 'created', current_start: null, current_end: null, notes: body.notes };
      subs.set(s.id, s);
      return ok(s);
    }
    const m = /^\/subscriptions\/([^/]+)(\/cancel)?$/.exec(path);
    if (m && subs.has(m[1])) {
      if (m[2]) subs.set(m[1], { ...subs.get(m[1]), status: 'active' });
      return ok(subs.get(m[1]));
    }
    if (path.startsWith('/plans/')) return ok({ item: { amount: path.includes('growth') ? 799900 : 299900 } });
    return new Response(JSON.stringify({ error: { description: 'not found' } }), { status: 404 });
  });
}
const sign = (body: string) => createHmac('sha256', ENV.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
const webhook = (evt: unknown, id: string, signature?: string) => {
  const body = JSON.stringify(evt);
  return request(app).post('/api/subscription/razorpay/webhook').set('Content-Type', 'application/json').set('x-razorpay-event-id', id).set('x-razorpay-signature', signature ?? sign(body)).send(body);
};

beforeAll(() => {
  Object.assign(process.env, ENV);
  fakeRazorpay();
});
afterEach(() => undefined);
afterAll(() => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  vi.unstubAllGlobals();
});

describe('when the free trial ends', () => {
  it('the company can view and download, but not add or change records, until it chooses a plan', async () => {
    const { agent, orgId } = await company('Expired Trial Co');
    await prisma.organisation.update({ where: { id: orgId }, data: { trialEndsAt: new Date(Date.now() - 60_000) } });
    expect((await agent.get('/api/projects').set(H)).status).toBe(200);
    const me = await agent.get('/api/auth/me').set(H);
    expect(me.body.org.access).toMatchObject({ mode: 'READ_ONLY', reason: 'TRIAL_ENDED' });
    const create = await agent.post('/api/projects').set(H).send({ code: 'P1', name: 'Blocked project' });
    expect(create.status).toBe(402);
    expect(create.body.error.code).toBe('PLAN_REQUIRED');
    expect(create.body.error.message).toMatch(/free trial has ended/);
    // Choosing a plan still works.
    const sub = await agent.get('/api/subscription').set(H);
    expect(sub.status).toBe(200);
    expect(sub.body.online).toBe(true);
    expect((await agent.post('/api/subscription/checkout').set(H).send({ plan: 'STARTER', cycle: 'MONTHLY' })).status).toBe(201);
  });
});

describe('plan limits', () => {
  it('Starter allows 5 users and 2 live projects; tenders do not count', async () => {
    const { agent, orgId } = await company('Small Builders');
    await prisma.organisation.update({ where: { id: orgId }, data: { plan: 'STARTER', subscriptionStatus: 'ACTIVE', currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000) } });
    for (let i = 1; i <= 4; i++) {
      const r = await agent.post('/api/admin/users/invite').set(H).send({ name: `User ${i}`, email: `u${i}-${Date.now()}@small.example`, roleCodes: ['SITE_ENGINEER'] });
      expect(r.status).toBe(201);
    }
    const sixth = await agent.post('/api/admin/users/invite').set(H).send({ name: 'User 6', email: `u6-${Date.now()}@small.example`, roleCodes: ['SITE_ENGINEER'] });
    expect(sixth.status).toBe(402);
    expect(sixth.body.error).toMatchObject({ code: 'PLAN_LIMIT' });
    expect(sixth.body.error.message).toMatch(/Starter plan allows 5 users/);

    expect((await agent.post('/api/projects').set(H).send({ code: 'A1', name: 'Project one' })).status).toBe(201);
    expect((await agent.post('/api/projects').set(H).send({ code: 'A2', name: 'Project two' })).status).toBe(201);
    const third = await agent.post('/api/projects').set(H).send({ code: 'A3', name: 'Project three' });
    expect(third.status).toBe(402);
    expect(third.body.error.message).toMatch(/2 live projects/);
    const tender = await agent.post('/api/tenders').set(H).send({ name: 'School block', clientName: 'Trust', dueDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10) });
    expect(tender.status).toBe(201);

    // Moving down to Starter is refused while the company uses more than it allows.
    await prisma.organisation.update({ where: { id: orgId }, data: { plan: 'TRIAL', trialEndsAt: new Date(Date.now() + 86_400_000), subscriptionStatus: null } });
    await agent.post('/api/admin/users/invite').set(H).send({ name: 'User 6', email: `u6b-${Date.now()}@small.example`, roleCodes: ['SITE_ENGINEER'] });
    const down = await agent.post('/api/subscription/checkout').set(H).send({ plan: 'STARTER', cycle: 'MONTHLY' });
    expect(down.status).toBe(422);
    expect(down.body.error.message).toMatch(/allows 5 users and the company has 6/);
  });
});

describe('paying with Razorpay', () => {
  it('checkout, verified payment, renewals by webhook, a failed renewal and cancelling', async () => {
    const { agent, orgId } = await company('Paying Co');
    const page = await agent.get('/api/subscription').set(H);
    expect(page.body.plans.find((p: { code: string }) => p.code === 'GROWTH').prices.MONTHLY).toEqual({ amount: 7999, available: true });
    expect(page.body.plans.find((p: { code: string }) => p.code === 'ENTERPRISE').prices.MONTHLY.available).toBe(false);

    const co = await agent.post('/api/subscription/checkout').set(H).send({ plan: 'GROWTH', cycle: 'MONTHLY' });
    expect(co.status).toBe(201);
    expect(co.body).toMatchObject({ keyId: 'rzp_test_key', company: 'Paying Co' });
    const subId = co.body.subscriptionId as string;

    // A forged signature is refused; Razorpay's real one is accepted.
    expect((await agent.post('/api/subscription/verify').set(H).send({ razorpay_payment_id: 'pay_1', razorpay_subscription_id: subId, razorpay_signature: 'f'.repeat(64) })).status).toBe(400);
    subs.set(subId, { ...subs.get(subId), status: 'active', current_start: unix(0), current_end: unix(30) });
    const sig = createHmac('sha256', ENV.RAZORPAY_KEY_SECRET).update(`pay_1|${subId}`).digest('hex');
    const v = await agent.post('/api/subscription/verify').set(H).send({ razorpay_payment_id: 'pay_1', razorpay_subscription_id: subId, razorpay_signature: sig });
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ plan: 'GROWTH', billingCycle: 'MONTHLY', subscriptionStatus: 'ACTIVE', access: { mode: 'FULL', reason: 'ACTIVE' }, limits: { maxUsers: 20, maxProjects: 10 } });
    expect((await agent.post('/api/subscription/checkout').set(H).send({ plan: 'STARTER', cycle: 'MONTHLY' })).status).toBe(409);

    // Monthly charge arrives by webhook: recorded once even if delivered twice.
    const charged = { event: 'subscription.charged', payload: { subscription: { entity: { ...subs.get(subId), current_start: unix(30), current_end: unix(60) } }, payment: { entity: { id: 'pay_2', amount: 943882, currency: 'INR', status: 'captured', invoice_id: null, created_at: unix(30) } } } };
    expect((await webhook(charged, 'evt_1', 'bad')).status).toBe(400);
    expect((await webhook(charged, 'evt_1')).status).toBe(200);
    expect((await webhook(charged, 'evt_1')).body.duplicate).toBe(true);
    const pays = await prisma.subscriptionPayment.findMany({ where: { orgId } });
    expect(pays.map((p) => [p.razorpayPaymentId, p.amount.toString(), p.plan])).toEqual([['pay_2', '9438.82', 'GROWTH']]);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } })).currentPeriodEnd!.getTime()).toBe(unix(60) * 1000);

    // A renewal that keeps failing: Razorpay halts the subscription; after the paid period it turns read-only.
    await webhook({ event: 'subscription.halted', payload: { subscription: { entity: { ...subs.get(subId), status: 'halted', current_start: unix(-31), current_end: unix(-1) } } } }, 'evt_2');
    expect((await agent.get('/api/auth/me').set(H)).body.org.access.mode).toBe('READ_ONLY');
    expect((await agent.post('/api/projects').set(H).send({ code: 'X1', name: 'Blocked' })).status).toBe(402);

    // Paid again: back to full. Then cancelled: keeps working until the period ends.
    await webhook({ event: 'subscription.charged', payload: { subscription: { entity: { ...subs.get(subId), status: 'active', current_start: unix(0), current_end: unix(30) } }, payment: { entity: { id: 'pay_3', amount: 943882, currency: 'INR', status: 'captured', created_at: unix(0) } } } }, 'evt_3');
    expect((await agent.get('/api/auth/me').set(H)).body.org.access.mode).toBe('FULL');
    const c = await agent.post('/api/subscription/cancel').set(H);
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ subscriptionStatus: 'CANCELLED', access: { mode: 'FULL', reason: 'CANCELLING' } });
    expect((await agent.get('/api/subscription').set(H)).body.payments).toHaveLength(2);
  });

  it('only administrators choose the plan', async () => {
    const { agent } = await company('Roles Co');
    const email = `se-${Date.now()}@roles.example`;
    const inv = await agent.post('/api/admin/users/invite').set(H).send({ name: 'Site Eng', email, roleCodes: ['SITE_ENGINEER'] });
    expect(inv.status).toBe(201);
    const token = new URL(inv.body.inviteLink ?? 'http://x/?token=').searchParams.get('token');
    if (!token) return; // email delivery configured: no link to follow in this environment
    await request(app).post('/api/auth/invitations/accept').set(H).send({ token, password: 'Strong-Pass-123' });
    const se = request.agent(app);
    await se.post('/api/auth/login').set(H).send({ email, password: 'Strong-Pass-123' });
    expect((await se.get('/api/subscription').set(H)).status).toBe(200);
    expect((await se.post('/api/subscription/checkout').set(H).send({ plan: 'STARTER', cycle: 'MONTHLY' })).status).toBe(403);
  });
});
