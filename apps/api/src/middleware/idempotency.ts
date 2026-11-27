import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { validationError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/**
 * POST requests may carry an `Idempotency-Key` (the offline outbox does): the first successful response is stored
 * and a retry with the same key gets that response instead of creating the record again — e.g. when the network
 * dropped after the server saved the form but before the phone got the answer. Keys are per user; kept 30 days.
 */
export async function idempotency(req: Request, res: Response, next: NextFunction) {
  const key = req.get('idempotency-key');
  if (req.method !== 'POST' || !key || !req.ctx) return next();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw validationError('Idempotency-Key must be 8–80 letters, digits, - or _');
  const userId = req.ctx.user.id;
  const seen = await prisma.idempotentRequest.findUnique({ where: { userId_key: { userId, key } } });
  if (seen) {
    if (seen.path !== req.originalUrl) throw validationError('This Idempotency-Key was already used for another request');
    res.setHeader('Idempotent-Replay', 'true');
    return res.status(seen.status).json(seen.body);
  }
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      prisma.idempotentRequest
        .create({ data: { userId, key, method: req.method, path: req.originalUrl, status: res.statusCode, body: (body ?? null) as never } })
        .catch((err: unknown) => logger.warn({ err, key }, 'idempotency key not stored'));
    }
    return json(body);
  };
  next();
}
