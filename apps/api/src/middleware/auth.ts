import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { sha256 } from '../lib/crypto.js';
import { unauthorized, forbidden } from '../lib/errors.js';
import { config } from '../config.js';
import { loadAccessContext, roleCodesFor, type AccessContext } from '../services/access.js';
import { getOrgSettings } from '../services/settings.js';
import { AppError } from '../lib/errors.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      ctx?: AccessContext;
    }
  }
}

export async function resolveSession(token: string | undefined) {
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { select: { status: true, org: { select: { suspendedAt: true } } } } } });
  if (!session || session.revokedAt || session.mfaPending) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() < now) return null;
  if (session.lastSeenAt.getTime() + config.sessionIdleHours * 3600_000 < now) return null;
  if (session.user.status !== 'ACTIVE') return null;
  if (session.user.org.suspendedAt) return null; // the operator suspended the company
  if (now - session.lastSeenAt.getTime() > 60_000) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }
  return session;
}

/** Requests a user who still has to set up two-step sign-in may make: their own account and sign-out. */
const MFA_ENROLMENT_PATHS = [/^\/api\/auth\/me(\?|$)/, /^\/api\/auth\/mfa\/(setup|enable)$/, /^\/api\/auth\/logout$/, /^\/api\/auth\/password\/change$/, /^\/api\/auth\/sessions/, /^\/api\/notifications(\?|$)/];

const mfaRolesCache = new Map<string, { roles: string[]; at: number }>();
/** Roles that must use two-step sign-in (organisation setting, cached for 30 seconds). */
export async function mfaRequiredRoles(orgId: string): Promise<string[]> {
  const hit = mfaRolesCache.get(orgId);
  if (hit && Date.now() - hit.at < 30_000) return hit.roles;
  const roles = (await getOrgSettings(prisma, orgId)).mfaRequiredRoles;
  mfaRolesCache.set(orgId, { roles, at: Date.now() });
  return roles;
}
export const clearMfaRolesCache = (orgId: string) => mfaRolesCache.delete(orgId);

/** True when the user holds a role that requires two-step sign-in and has not set it up yet. */
export async function mfaEnrolmentRequired(ctx: AccessContext): Promise<boolean> {
  if (ctx.user.mfaEnabled) return false;
  const required = await mfaRequiredRoles(ctx.orgId);
  if (!required.length) return false;
  const held = new Set([...roleCodesFor(ctx), ...[...ctx.projectRoleCodes.values()].flat()]);
  return required.some((r) => held.has(r));
}

/** Requires a valid session and attaches the access context. */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const session = await resolveSession(req.cookies?.[config.cookieName]);
  if (!session) throw unauthorized('Your session has expired. Please sign in again.');
  req.ctx = await loadAccessContext(session.userId, session.id, req);
  if (!MFA_ENROLMENT_PATHS.some((p) => p.test(req.originalUrl)) && (await mfaEnrolmentRequired(req.ctx)))
    throw new AppError(403, 'MFA_ENROLMENT_REQUIRED', 'Your role requires two-step sign-in. Set it up under My account before continuing.');
  next();
}

/**
 * CSRF defence: state-changing requests must carry a custom header that browsers
 * will not send cross-origin without a CORS preflight (which our CORS policy rejects).
 */
export function requireCsrfHeader(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'toprock') throw forbidden('Missing request header');
  next();
}

export function ctxOf(req: Request): AccessContext {
  if (!req.ctx) throw unauthorized();
  return req.ctx;
}
