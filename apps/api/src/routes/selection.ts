import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { param, parseBody } from '../lib/http.js';
import { AppError, validationError } from '../lib/errors.js';
import { ctxOf } from '../middleware/auth.js';
import { assertProjectAccess, loadAccessContext, type AccessContext } from '../services/access.js';
import { audit } from '../services/audit.js';
import { emailConfigured, sendEmailNow } from '../services/email.js';
import { loadSelection, parseIds, readSelectionToken, selectionDef, selectionLink, selectionMessage, selectionPdf, selectionXlsx } from '../services/selection.js';
import { getResource } from '../resources/router.js';

/** /projects/:projectId/selection — what can be done with documents ticked in a register. */
export const selectionRouter = Router({ mergeParams: true });

selectionRouter.use(async (req, _res, next) => {
  await assertProjectAccess(prisma, ctxOf(req), param(req, 'projectId'));
  next();
});

async function picked(ctx: AccessContext, projectId: string, key: unknown, ids: unknown) {
  const def = selectionDef(String(key ?? ''));
  const records = await loadSelection(ctx, projectId, def, parseIds(ids));
  return { def, records };
}

/** One PDF of the documents on the letterhead. */
selectionRouter.get('/pdf', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  const { def, records } = await picked(ctx, projectId, req.query.key, req.query.ids);
  const { pdf, fileName } = await selectionPdf(ctx.orgId, projectId, def, records);
  await audit(prisma, ctx, { action: 'EXPORT', entityType: def.model, entityId: records[0].id, projectId, summary: `${records.length} ${def.plural.toLowerCase()} downloaded as one PDF` });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(pdf);
});

/** The rows as Excel with totals. */
selectionRouter.get('/xlsx', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  const { def, records } = await picked(ctx, projectId, req.query.key, req.query.ids);
  const { xlsx, fileName } = await selectionXlsx(ctx.orgId, projectId, def, records, ctx.user.name);
  await audit(prisma, ctx, { action: 'EXPORT', entityType: def.model, entityId: records[0].id, projectId, summary: `${records.length} ${def.plural.toLowerCase()} exported to Excel` });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(xlsx);
});

const shareSchema = z.object({ key: z.string(), ids: z.array(z.string()).min(1), note: z.string().max(1000).optional() });

/** A WhatsApp-ready message with a 7-day link to the PDF (opens without signing in). */
selectionRouter.post('/share', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  const b = parseBody(shareSchema, req.body);
  const { def, records } = await picked(ctx, projectId, b.key, b.ids);
  const [org, project] = await Promise.all([prisma.organisation.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { name: true } }), prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true } })]);
  const link = selectionLink(ctx.orgId, projectId, def.key, records.map((r) => r.id), ctx.user.id);
  await audit(prisma, ctx, { action: 'SHARE_LINK', entityType: def.model, entityId: records[0].id, projectId, summary: `Link to ${records.length} ${def.plural.toLowerCase()} made for sharing (valid 7 days)` });
  res.json({ link, text: selectionMessage(org.name, project, def, records, link, b.note), email: emailConfigured() });
});

/** Emails the PDF to one or more addresses (when email is set up). */
selectionRouter.post('/email', async (req, res) => {
  const ctx = ctxOf(req);
  const projectId = param(req, 'projectId');
  const b = parseBody(shareSchema.extend({ to: z.array(z.string().email()).min(1).max(10) }), req.body);
  if (!emailConfigured()) throw validationError('Email is not set up yet (Settings → Integrations). Use WhatsApp, or download the PDF.');
  const { def, records } = await picked(ctx, projectId, b.key, b.ids);
  const [org, project] = await Promise.all([prisma.organisation.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { name: true } }), prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { code: true, name: true } })]);
  const { pdf, fileName } = await selectionPdf(ctx.orgId, projectId, def, records);
  const text = selectionMessage(org.name, project, def, records, 'attached', b.note).replace(/\*/g, '').replace('PDF: attached', 'The PDF is attached.');
  const r = await sendEmailNow({ to: b.to, subject: `${def.plural}: ${project.code} (${records.length})`, text: `${text}\n\nSent by ${ctx.user.name}.`, attachments: [{ filename: fileName, content: pdf, contentType: 'application/pdf' }], company: org.name });
  if (!r.sent) throw new AppError(502, 'EMAIL_FAILED', `The email could not be sent: ${r.error ?? 'unknown error'}`);
  await audit(prisma, ctx, { action: 'EMAIL_SENT', entityType: def.model, entityId: records[0].id, projectId, summary: `${records.length} ${def.plural.toLowerCase()} emailed to ${b.to.join(', ')}` });
  res.json({ sent: true });
});

/** The PDF behind a shared link (no login). The records are read with the rights of the person who shared them. */
export const publicSelectionRouter = Router();
publicSelectionRouter.get('/docs/:token', async (req, res) => {
  const t = readSelectionToken(String(req.params.token));
  if (!t) throw new AppError(404, 'NOT_FOUND', 'This link has expired or is not valid. Ask for a new one.');
  // The person who shared it must still be active in a company that is not suspended.
  const sharer = await prisma.user.findUnique({ where: { id: t.userId }, select: { status: true, orgId: true, org: { select: { suspendedAt: true } } } });
  if (!sharer || sharer.status !== 'ACTIVE' || sharer.orgId !== t.orgId || sharer.org.suspendedAt) throw new AppError(404, 'NOT_FOUND', 'This link is no longer valid. Ask for a new one.');
  const ctx = await loadAccessContext(t.userId, 'shared-link');
  const def = selectionDef(t.key);
  const records = [];
  for (const id of t.ids) {
    try {
      records.push(await getResource(ctx, def, { orgId: t.orgId, projectId: t.projectId }, id));
    } catch {
      // A document deleted or no longer visible since the link was made is left out.
    }
  }
  if (!records.length) throw new AppError(404, 'NOT_FOUND', 'These documents are no longer available.');
  const { pdf, fileName } = await selectionPdf(t.orgId, t.projectId, def, records);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});
