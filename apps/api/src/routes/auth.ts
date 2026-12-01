import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { MODULES, PRODUCT_NAME, TRIAL_DAYS, combinedMenu, orgAccess, roleMenu } from '@toprock/shared';
import { bootstrapOrganisation } from '../services/bootstrap.js';
import { isPlatformAdmin } from '../services/platform.js';
import { prisma, transaction } from '../lib/prisma.js';
import { config } from '../config.js';
import { emailConfigured, sendEmail } from '../services/email.js';
import { parseBody } from '../lib/http.js';
import { AppError, badRequest, unauthorized, validationError, forbidden } from '../lib/errors.js';
import { hashPassword, verifyPassword, randomToken, sha256, passwordPolicyErrors, generateTotpSecret, verifyTotp } from '../lib/crypto.js';
import { requireAuth, ctxOf, mfaEnrolmentRequired } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { permissionsFor, roleCodesFor, accessibleProjectIds } from '../services/access.js';
import { getOrgSettings } from '../services/settings.js';
import { logger } from '../lib/logger.js';

export const authRouter = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: config.relaxedLimits ? 10_000 : 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again in a few minutes.' } } });

/** Without "keep me signed in" the cookie lasts until the browser closes (the session itself still expires on time). */
function cookieOpts(maxAgeMs: number, remember = true) {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax' as const, path: '/', ...(remember ? { maxAge: maxAgeMs } : {}) };
}

async function startSession(userId: string, ip: string | undefined, ua: string | undefined, mfaPending: boolean) {
  const token = randomToken();
  const ttl = mfaPending ? 10 * 60_000 : config.sessionTtlHours * 3600_000;
  await prisma.session.create({ data: { userId, tokenHash: sha256(token), mfaPending, ip, userAgent: ua?.slice(0, 300), expiresAt: new Date(Date.now() + ttl) } });
  return { token, ttl };
}

const MAX_FAILED = 5;

/** Sign-ups per address: a few per hour is plenty for a person, and keeps scripted sign-ups out. */
const signupLimiter = rateLimit({ windowMs: 60 * 60_000, limit: config.relaxedLimits ? 10_000 : 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-ups from this network. Try again later.' } } });

/** A short unique code for a new company, from its name (e.g. "Sri Balaji Builders" → SRIBALAJI, SRIBALAJI2…). */
async function freeOrgCode(name: string) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'COMPANY';
  for (let i = 1; i < 1000; i++) {
    const code = i === 1 ? base : `${base.slice(0, 10 - String(i).length)}${i}`;
    if (!(await prisma.organisation.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
  return `${base.slice(0, 4)}${randomToken().replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()}`;
}

/**
 * A company creates its own workspace: the organisation with its default roles, document types, units, workflows
 * and labour norms, and the person signing up as its administrator. The workspace starts on a trial and the person
 * is signed in straight away.
 */
authRouter.get('/signup', (_req, res) => {
  res.json({ enabled: config.signupEnabled, trialDays: TRIAL_DAYS });
});

authRouter.post('/signup', signupLimiter, async (req, res) => {
  if (!config.signupEnabled) throw forbidden('New companies cannot sign up here. Ask the operator for an account.');
  const body = parseBody(
    z.object({
      companyName: z.string().trim().min(2, 'Enter the company name').max(120),
      name: z.string().trim().min(2, 'Enter your name').max(120),
      email: z.string().trim().email('Enter a valid email').max(200),
      phone: z.string().trim().max(30).optional(),
      password: z.string().max(200),
    }),
    req.body,
  );
  const email = body.email.toLowerCase();
  const errs = passwordPolicyErrors(body.password);
  if (errs.length) throw validationError(`Password needs ${errs.join(', ')}`);
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in, or reset your password.');
  const passwordHash = await hashPassword(body.password);
  const code = await freeOrgCode(body.companyName);
  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86_400_000);
  const { org, user } = await transaction(async (tx) => {
    const org = await bootstrapOrganisation(tx, { code, name: body.companyName });
    await tx.organisation.update({ where: { id: org.id }, data: { plan: 'TRIAL', trialEndsAt } });
    const admin = await tx.role.findUniqueOrThrow({ where: { orgId_code: { orgId: org.id, code: 'SUPER_ADMIN' } } });
    const user = await tx.user.create({ data: { orgId: org.id, email, name: body.name, phone: body.phone || null, designation: 'Administrator', passwordHash, passwordChangedAt: new Date(), lastLoginAt: new Date(), roles: { create: [{ roleId: admin.id }] } } });
    await audit(tx, { orgId: org.id, ip: req.ip, userAgent: req.get('user-agent') }, { action: 'SIGNUP', entityType: 'organisation', entityId: org.id, summary: `${body.companyName} signed up (${email}); trial until ${trialEndsAt.toISOString().slice(0, 10)}` });
    return { org, user };
  });
  const { token, ttl } = await startSession(user.id, req.ip, req.get('user-agent'), false);
  res.cookie(config.cookieName, token, cookieOpts(ttl, true));
  logger.info({ org: org.code }, 'company signed up');
  res.status(201).json({ ok: true, org: { id: org.id, name: org.name, code: org.code, trialEndsAt } });
});

authRouter.post('/login', limiter, async (req, res) => {
  const { email, password, remember } = parseBody(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200), remember: z.boolean().default(true) }), req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  const generic = unauthorized('Invalid email or password');
  if (!user || user.status !== 'ACTIVE') {
    await verifyPassword(password, 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA'); // equalise timing
    throw generic;
  }
  const suspended = await prisma.organisation.findUnique({ where: { id: user.orgId }, select: { suspendedAt: true } });
  if (suspended?.suspendedAt) throw forbidden('This company\'s account is suspended. Contact support to restore it.');
  if (user.lockedUntil && user.lockedUntil > new Date()) throw forbidden('Account temporarily locked after repeated failed sign-ins. Try again later or reset your password.');
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLogins + 1;
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + 15 * 60_000) : null } });
    await audit(prisma, { orgId: user.orgId, ip: req.ip, userAgent: req.get('user-agent') }, { action: 'LOGIN_FAILED', entityType: 'user', entityId: user.id, summary: `Failed sign-in for ${user.email}` });
    throw generic;
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
  const { token, ttl } = await startSession(user.id, req.ip, req.get('user-agent'), user.mfaEnabled);
  res.cookie(config.cookieName, token, cookieOpts(ttl, remember));
  if (user.mfaEnabled) return res.json({ mfaRequired: true });
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit(prisma, { orgId: user.orgId, ip: req.ip, userAgent: req.get('user-agent') }, { action: 'LOGIN', entityType: 'user', entityId: user.id, summary: `${user.email} signed in` });
  res.json({ mfaRequired: false });
});

authRouter.post('/mfa/verify', limiter, async (req, res) => {
  const { code, remember } = parseBody(z.object({ code: z.string().regex(/^\d{6}$/), remember: z.boolean().default(true) }), req.body);
  const token = req.cookies?.[config.cookieName];
  if (!token) throw unauthorized();
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!session || !session.mfaPending || session.revokedAt || session.expiresAt < new Date() || !session.user.mfaSecret) throw unauthorized('Sign in again');
  if (!verifyTotp(session.user.mfaSecret, code)) throw unauthorized('Invalid verification code');
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  const fresh = await startSession(session.userId, req.ip, req.get('user-agent'), false);
  res.cookie(config.cookieName, fresh.token, cookieOpts(fresh.ttl, remember));
  await prisma.user.update({ where: { id: session.userId }, data: { lastLoginAt: new Date() } });
  await audit(prisma, { orgId: session.user.orgId, ip: req.ip }, { action: 'LOGIN', entityType: 'user', entityId: session.userId, summary: `${session.user.email} signed in (MFA)` });
  res.json({ ok: true });
});

authRouter.post('/logout', async (req, res) => {
  const token = req.cookies?.[config.cookieName];
  if (token) await prisma.session.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(config.cookieName, { path: '/' });
  res.json({ ok: true });
});

authRouter.post('/password/forgot', limiter, async (req, res) => {
  const { email } = parseBody(z.object({ email: z.string().email() }), req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  let devToken: string | undefined;
  if (user && user.status === 'ACTIVE') {
    const token = randomToken();
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60 * 60_000) } });
    const link = `${config.appBaseUrl}/reset-password?token=${token}`;
    void sendEmail({ to: user.email, subject: `Reset your ${PRODUCT_NAME} password`, text: `Hello ${user.name},\n\nSomeone (hopefully you) asked to reset the password for your ${PRODUCT_NAME} account. The link below works once and expires in 1 hour.\n\nIf you did not ask for this, ignore this email; your password stays the same.`, action: { url: link, label: 'Reset password' } });
    // Development without email: show the link so the flow can be tested.
    if (!config.isProd && !emailConfigured()) {
      logger.info({ link }, 'password reset link (development only, email not configured)');
      devToken = token;
    }
    await audit(prisma, { orgId: user.orgId, ip: req.ip }, { action: 'PASSWORD_RESET_REQUESTED', entityType: 'user', entityId: user.id });
  }
  // Same response whether or not the account exists.
  res.json({ ok: true, ...(devToken && !config.isProd ? { devToken } : {}) });
});

authRouter.post('/password/reset', limiter, async (req, res) => {
  const { token, password } = parseBody(z.object({ token: z.string().min(10), password: z.string().max(200) }), req.body);
  const errs = passwordPolicyErrors(password);
  if (errs.length) throw validationError(`Password needs ${errs.join(', ')}`);
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!row || row.usedAt || row.expiresAt < new Date()) throw badRequest('This reset link is invalid or has expired');
  await transaction(async (tx) => {
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null } });
    await tx.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await tx.session.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, { orgId: row.user.orgId, ip: req.ip }, { action: 'PASSWORD_RESET', entityType: 'user', entityId: row.userId });
  });
  res.json({ ok: true });
});

authRouter.post('/invitations/accept', limiter, async (req, res) => {
  const { token, password } = parseBody(z.object({ token: z.string().min(10), password: z.string().max(200) }), req.body);
  const errs = passwordPolicyErrors(password);
  if (errs.length) throw validationError(`Password needs ${errs.join(', ')}`);
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: sha256(token) } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw badRequest('This invitation is invalid or has expired');
  await transaction(async (tx) => {
    const user = await tx.user.update({ where: { email: inv.email }, data: { passwordHash: await hashPassword(password), status: 'ACTIVE', passwordChangedAt: new Date() } });
    await tx.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } });
    await audit(tx, { orgId: inv.orgId, ip: req.ip }, { action: 'INVITATION_ACCEPTED', entityType: 'user', entityId: user.id });
  });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : null;
  const [user, org, projectIds] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { id: true, name: true, email: true, designation: true, department: true, mfaEnabled: true, employeeId: true } }),
    prisma.organisation.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { id: true, name: true, code: true, baseCurrency: true, isDemo: true, plan: true, trialEndsAt: true, billingCycle: true, subscriptionStatus: true, currentPeriodEnd: true, logo: { select: { updatedAt: true } } } }),
    accessibleProjectIds(prisma, ctx),
  ]);
  const projects = await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, code: true, name: true, status: true, currency: true, isDemo: true, location: true, clientId: true }, orderBy: { name: 'asc' } });
  // Project to open when the browser has none remembered: where this person last worked (last 90 days),
  // else the first active project, else the first one.
  const lastUsed = projectIds.length
    ? await prisma.auditEvent.findFirst({ where: { orgId: ctx.orgId, actorId: ctx.user.id, projectId: { in: projectIds }, createdAt: { gte: new Date(Date.now() - 90 * 86_400_000) } }, orderBy: { createdAt: 'desc' }, select: { projectId: true } })
    : null;
  const defaultProjectId = lastUsed?.projectId ?? projects.find((p) => p.status === 'ACTIVE')?.id ?? projects[0]?.id ?? null;
  const settings = await getOrgSettings(prisma, ctx.orgId);
  const validProject = projectId && projectIds.includes(projectId) ? projectId : null;
  const menuRoles = (await prisma.userRole.findMany({ where: { userId: ctx.user.id, OR: [{ projectId: null }, ...(validProject ? [{ projectId: validProject }] : [])] }, select: { role: { select: { code: true, menuModules: true, menuCustomised: true } } } })).map((u) => u.role);
  const { logo, ...orgInfo } = org;
  res.json({
    user,
    /** logoVersion changes when the logo does (cache key for /api/admin/settings/logo); null = no logo. */
    org: { ...orgInfo, logoVersion: logo ? logo.updatedAt.getTime() : null, access: orgAccess(org) },
    /** Runs the service: may open the platform console. */
    platformAdmin: isPlatformAdmin(ctx),
    projects,
    defaultProjectId,
    mfaEnrolmentRequired: await mfaEnrolmentRequired(ctx),
    permissions: permissionsFor(ctx, validProject),
    roles: roleCodesFor(ctx, validProject),
    visibleModules: settings.visibleModules.filter((k) => MODULES.some((m) => m.key === k)),
    /** The user's sidebar: modules of their roles' menus (org roles, plus roles for the current project); null = no limit. */
    menuModules: combinedMenu(menuRoles.map((r) => roleMenu(r))),
    whatsappContacts: settings.whatsappContacts,
  });
});

authRouter.post('/password/change', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  const { currentPassword, newPassword } = parseBody(z.object({ currentPassword: z.string(), newPassword: z.string().max(200) }), req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw unauthorized('Current password is incorrect');
  const errs = passwordPolicyErrors(newPassword);
  if (errs.length) throw validationError(`Password needs ${errs.join(', ')}`);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() } });
  await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: ctx.sessionId } }, data: { revokedAt: new Date() } });
  await audit(prisma, ctx, { action: 'PASSWORD_CHANGED', entityType: 'user', entityId: user.id });
  res.json({ ok: true });
});

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  const sessions = await prisma.session.findMany({ where: { userId: ctx.user.id, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true }, orderBy: { lastSeenAt: 'desc' } });
  res.json(sessions.map((s) => ({ ...s, current: s.id === ctx.sessionId })));
});

authRouter.post('/sessions/:id/revoke', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  await prisma.session.updateMany({ where: { id: String(req.params.id), userId: ctx.user.id }, data: { revokedAt: new Date() } });
  await audit(prisma, ctx, { action: 'SESSION_REVOKED', entityType: 'session', entityId: String(req.params.id) });
  res.json({ ok: true });
});

// Optional MFA enrolment (TOTP). Secret is shown once; enabling requires a valid code.
authRouter.post('/mfa/setup', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  const secret = generateTotpSecret();
  await prisma.user.update({ where: { id: ctx.user.id }, data: { mfaSecret: secret, mfaEnabled: false } });
  res.json({ secret, otpauthUrl: `otpauth://totp/${encodeURIComponent(PRODUCT_NAME)}:${encodeURIComponent(ctx.user.email)}?secret=${secret}&issuer=${encodeURIComponent(PRODUCT_NAME)}` });
});

authRouter.post('/mfa/enable', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  const { code, remember } = parseBody(z.object({ code: z.string().regex(/^\d{6}$/), remember: z.boolean().default(true) }), req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!user.mfaSecret || !verifyTotp(user.mfaSecret, code)) throw validationError('Invalid verification code');
  await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
  await audit(prisma, ctx, { action: 'MFA_ENABLED', entityType: 'user', entityId: user.id });
  res.json({ ok: true });
});

authRouter.post('/mfa/disable', requireAuth, async (req, res) => {
  const ctx = ctxOf(req);
  const { password } = parseBody(z.object({ password: z.string() }), req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!(await verifyPassword(password, user.passwordHash))) throw unauthorized('Password is incorrect');
  await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null } });
  await audit(prisma, ctx, { action: 'MFA_DISABLED', entityType: 'user', entityId: user.id });
  res.json({ ok: true });
});
