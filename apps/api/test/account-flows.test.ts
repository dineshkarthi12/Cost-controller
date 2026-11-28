/* eslint-disable @typescript-eslint/no-explicit-any */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, PASSWORD, prisma, setupWorld, type World } from './helpers.js';
import { randomToken, sha256, totp } from '../src/lib/crypto.js';

/** MFA enrolment, sign-in with MFA and disabling it; completing a password reset; accepting an invitation. */
let w: World;
const NEW_PASSWORD = 'Another-Strong#2026';

const agent = () => request.agent(app);
const post = (a: ReturnType<typeof agent>, url: string, body: object = {}) => a.post(`/api${url}`).set('X-Requested-With', 'toprock').send(body);
const signIn = (a: ReturnType<typeof agent>, email: string, password = PASSWORD) => post(a, '/auth/login', { email, password });

beforeAll(async () => {
  w = await setupWorld();
});

describe('multi-factor sign-in (TOTP)', () => {
  it('enrols, signs in with a code, and is disabled only with the password', async () => {
    const email = w.users.qs.email;
    const a = agent();
    expect((await signIn(a, email)).body).toEqual({ mfaRequired: false });

    const setup = await post(a, '/auth/mfa/setup');
    expect(setup.status).toBe(200);
    expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Cost%20Control:.*issuer=Cost%20Control/);
    const secret: string = setup.body.secret;
    // Not on until a valid code is given.
    expect((await post(a, '/auth/mfa/enable', { code: '000000' })).status).toBe(422);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).mfaEnabled).toBe(false);
    expect((await post(a, '/auth/mfa/enable', { code: totp(secret) })).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).mfaEnabled).toBe(true);

    // Sign-in now stops at the code; the half-signed-in session cannot use the API.
    const b = agent();
    expect((await signIn(b, email)).body).toEqual({ mfaRequired: true });
    expect((await b.get('/api/projects').set('X-Requested-With', 'toprock')).status).toBe(401);
    expect((await post(b, '/auth/mfa/verify', { code: '123456' === totp(secret) ? '654321' : '123456' })).status).toBe(401);
    expect((await post(b, '/auth/mfa/verify', { code: totp(secret) })).status).toBe(200);
    expect((await b.get('/api/auth/me').set('X-Requested-With', 'toprock')).status).toBe(200);
    // The pending session was replaced, so its cookie cannot be verified twice.
    expect((await post(b, '/auth/mfa/verify', { code: totp(secret) })).status).toBe(401);

    expect((await post(b, '/auth/mfa/disable', { password: 'wrong-password' })).status).toBe(401);
    expect((await post(b, '/auth/mfa/disable', { password: PASSWORD })).status).toBe(200);
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(u.mfaEnabled).toBe(false);
    expect(u.mfaSecret).toBeNull();
    expect((await signIn(agent(), email)).body).toEqual({ mfaRequired: false });
    const actions = (await prisma.auditEvent.findMany({ where: { entityId: u.id, action: { in: ['MFA_ENABLED', 'MFA_DISABLED'] } } })).map((e) => e.action).sort();
    expect(actions).toEqual(['MFA_DISABLED', 'MFA_ENABLED']);
  });
});

describe('password reset', () => {
  it('sets a new password once, signs out every session and refuses used or expired links', async () => {
    const email = w.users.se.email;
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const old = agent();
    await signIn(old, email);
    const token = randomToken();
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });

    expect((await post(agent(), '/auth/password/reset', { token, password: 'short' })).status).toBe(422);
    expect((await post(agent(), '/auth/password/reset', { token, password: NEW_PASSWORD })).status).toBe(200);
    expect((await old.get('/api/auth/me').set('X-Requested-With', 'toprock')).status).toBe(401);
    expect((await signIn(agent(), email)).status).toBe(401);
    expect((await signIn(agent(), email, NEW_PASSWORD)).status).toBe(200);
    expect((await post(agent(), '/auth/password/reset', { token, password: NEW_PASSWORD })).status).toBe(400);

    const expired = randomToken();
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(expired), expiresAt: new Date(Date.now() - 1000) } });
    expect((await post(agent(), '/auth/password/reset', { token: expired, password: NEW_PASSWORD })).status).toBe(400);
    expect(await prisma.auditEvent.count({ where: { entityId: user.id, action: 'PASSWORD_RESET' } })).toBe(1);
  });
});

describe('invitation', () => {
  it('lets the invited person set a password and sign in, once', async () => {
    const email = `invitee.${w.tag.toLowerCase()}@test.example`;
    const r = await w.c.admin.ok.post('/admin/users/invite', { name: 'New Engineer', email, roleCodes: ['SITE_ENGINEER'] });
    // Without email set up the link comes back to the administrator.
    const token = new URL(r.inviteLink).searchParams.get('token')!;
    expect((await signIn(agent(), email)).status).toBe(401);
    expect((await post(agent(), '/auth/invitations/accept', { token, password: 'weak' })).status).toBe(422);
    expect((await post(agent(), '/auth/invitations/accept', { token, password: NEW_PASSWORD })).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).status).toBe('ACTIVE');
    const a = agent();
    expect((await signIn(a, email, NEW_PASSWORD)).status).toBe(200);
    const me = await a.get('/api/auth/me').set('X-Requested-With', 'toprock');
    expect(me.body.roles).toContain('SITE_ENGINEER');
    expect((await post(agent(), '/auth/invitations/accept', { token, password: NEW_PASSWORD })).status).toBe(400);
  });
});

describe('two-step sign-in required for chosen roles', () => {
  it('lets a finance user only set it up, then everything opens', async () => {
    expect((await w.c.admin.put('/admin/settings', { settings: { mfaRequiredRoles: ['NO_SUCH_ROLE'] } })).status).toBe(422);
    await w.c.admin.ok.put('/admin/settings', { settings: { mfaRequiredRoles: ['FINANCE_OFFICER'] } });
    const a = agent();
    expect((await signIn(a, w.users.fin.email)).body).toEqual({ mfaRequired: false });
    const blocked = await a.get('/api/projects').set('X-Requested-With', 'toprock');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('MFA_ENROLMENT_REQUIRED');
    const me = await a.get('/api/auth/me').set('X-Requested-With', 'toprock');
    expect(me.status).toBe(200);
    expect(me.body.mfaEnrolmentRequired).toBe(true);
    // Other roles are not affected.
    const pm = agent();
    await signIn(pm, w.users.pm.email);
    expect((await pm.get('/api/projects').set('X-Requested-With', 'toprock')).status).toBe(200);

    const setup = await post(a, '/auth/mfa/setup');
    expect((await post(a, '/auth/mfa/enable', { code: totp(setup.body.secret) })).status).toBe(200);
    expect((await a.get('/api/projects').set('X-Requested-With', 'toprock')).status).toBe(200);
    expect((await a.get('/api/auth/me').set('X-Requested-With', 'toprock')).body.mfaEnrolmentRequired).toBe(false);
    await w.c.admin.ok.put('/admin/settings', { settings: { mfaRequiredRoles: [] } });
  });
});
