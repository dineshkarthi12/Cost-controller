import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, day, PASSWORD, prisma, setupWorld, type World } from './helpers.js';

/** The offline outbox retries with an Idempotency-Key: a retry must not create a second record. */
let w: World;
let se: ReturnType<typeof request.agent>;
beforeAll(async () => {
  w = await setupWorld();
  se = request.agent(app);
  await se.post('/api/auth/login').set('X-Requested-With', 'toprock').send({ email: w.users.se.email, password: PASSWORD });
});

const post = (path: string, body: object, key?: string) => {
  const r = se.post(`/api${path}`).set('X-Requested-With', 'toprock');
  if (key) r.set('Idempotency-Key', key);
  return r.send(body);
};

describe('Idempotency-Key', () => {
  it('replays the first response for a retry and creates one record', async () => {
    const body = { date: day(-1), shift: 'DAY', weather: 'CLEAR', activitiesPerformed: 'Sent from the phone while offline' };
    const a = await post(`${w.P}/r/siteDiaries`, body, 'outbox-abc-12345');
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await post(`${w.P}/r/siteDiaries`, body, 'outbox-abc-12345');
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    expect(await prisma.siteDiary.count({ where: { projectId: w.project.id, activitiesPerformed: body.activitiesPerformed } })).toBe(1);
  });
  it('refuses a key reused for another request, and bad keys', async () => {
    expect((await post(`${w.P}/r/mrs`, {}, 'outbox-abc-12345')).status).toBe(422);
    expect((await post(`${w.P}/r/siteDiaries`, {}, 'bad key!')).status).toBe(422);
  });
  it('does not store failed requests, so a corrected retry goes through', async () => {
    const bad = await post(`${w.P}/r/siteDiaries`, { shift: 'DAY' }, 'outbox-fix-67890');
    expect(bad.status).toBe(422);
    const ok = await post(`${w.P}/r/siteDiaries`, { date: day(-2), shift: 'DAY', weather: 'CLEAR', activitiesPerformed: 'Corrected' }, 'outbox-fix-67890');
    expect(ok.status).toBe(201);
  });
});
