import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, PASSWORD, setupWorld, type World } from './helpers.js';
import { config } from '../src/config.js';

/** Attachments are checked by their content, not by the name or type the browser sends, and are size-limited. */
let w: World;
let pm: ReturnType<typeof request.agent>;
let entityId: string;
const PDF = Buffer.from('%PDF-1.4\n% delivery note\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

beforeAll(async () => {
  w = await setupWorld();
  pm = request.agent(app);
  await pm.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.pm.email, password: PASSWORD });
  const mr = await w.c.se.ok.post(`${w.P}/r/mrs`, { department: 'Site', requiredBy: new Date(Date.now() + 864e6).toISOString().slice(0, 10), priority: 'MEDIUM', costCodeId: w.cc.material.id, justification: 'Test', lines: [{ materialId: w.cement.id, qty: '1', unit: 'BAG' }] });
  entityId = mr.id;
});

const attach = (buf: Buffer, filename: string, contentType: string) =>
  pm.post(`/api${w.P}/attachments`).set('X-Requested-With', 'toprock').field('entityType', 'materialRequisition').field('entityId', entityId).attach('files', buf, { filename, contentType });

describe('file uploads', () => {
  it('stores a real PDF unchanged and serves it with its checksum', async () => {
    const r = await attach(PDF, 'delivery-note.pdf', 'application/pdf');
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const fileId: string = r.body[0].fileId;
    const got = await pm.get(`/api/files/${fileId}`).set('X-Requested-With', 'toprock').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toMatch(/application\/pdf/);
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(got.headers['x-file-sha256']).toBe(crypto.createHash('sha256').update(PDF).digest('hex'));
    expect(Buffer.compare(got.body as Buffer, PDF)).toBe(0);
  });

  it('refuses a program or a web page renamed to .pdf', async () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 0x90)]);
    let r = await attach(exe, 'invoice.pdf', 'application/pdf');
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/file type not allowed/);
    r = await attach(Buffer.from('<html><script>alert(1)</script></html>'), 'invoice.pdf', 'application/pdf');
    expect(r.status).toBe(422);
    r = await attach(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), 'photo.png', 'image/png');
    expect(r.status).toBe(422);
  });

  it('refuses files over the size limit', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(config.maxUploadBytes + 1 - PDF.length, 0x20)]);
    const r = await attach(big, 'scan.pdf', 'application/pdf');
    expect(r.status).toBe(400);
    expect(r.body.error.message).toBe('File is too large');
  });
});
