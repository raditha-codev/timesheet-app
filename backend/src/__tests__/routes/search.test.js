const request = require('supertest');
const express = require('express');
const { initializeDatabase, closeDatabase, getDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const searchRoutes = require('../../routes/search');

jest.unmock('sqlite3');

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/clients', clientRoutes);
  app.use('/api/work-entries', workEntryRoutes);
  app.use('/api/search', searchRoutes);
  app.use(errorHandler);
  return app;
}

describe('FTS5 Search Routes (GET /api/search)', () => {
  let app;
  const userA = 'alice@example.com';
  const userB = 'bob@example.com';
  let clientId;

  beforeEach(async () => {
    await closeDatabase();
    await initializeDatabase();
    app = createTestApp();

    const clientRes = await request(app)
      .post('/api/clients')
      .set('x-user-email', userA)
      .send({ name: 'Acme Corp' })
      .expect(201);
    clientId = clientRes.body.client.id;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('requires authentication', async () => {
    await request(app).get('/api/search?q=invoice').expect(401);
  });

  it('returns 400 when q query parameter is missing', async () => {
    const res = await request(app)
      .get('/api/search')
      .set('x-user-email', userA)
      .expect(400);
    expect(res.body.error).toMatch(/q/i);
  });

  it('matches descriptions with BM25 ranking and joins client names', async () => {
    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 2,
        date: '2026-01-10',
        description: 'Reviewed quarterly budget notes and general admin tasks'
      })
      .expect(201);

    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 3,
        date: '2026-01-11',
        description: 'Implemented OAuth authentication endpoint and OAuth token refresh tests'
      })
      .expect(201);

    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 1,
        date: '2026-01-12',
        description: 'Quick OAuth discussion'
      })
      .expect(201);

    const res = await request(app)
      .get('/api/search')
      .query({ q: 'OAuth' })
      .set('x-user-email', userA)
      .expect(200);

    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0].client_name).toBe('Acme Corp');
    expect(typeof res.body.results[0].rank).toBe('number');
    // BM25 rank is negative (lower = better match), so sorted ascending
    expect(res.body.results[0].rank).toBeLessThanOrEqual(res.body.results[1].rank);
    expect(res.body.results.every((r) => r.description.includes('OAuth'))).toBe(true);
  });

  it('keeps FTS index synced on UPDATE and DELETE', async () => {
    const createRes = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 2,
        date: '2026-01-15',
        description: 'Initial graphql schema draft'
      })
      .expect(201);

    const entryId = createRes.body.workEntry.id;

    let res = await request(app)
      .get('/api/search')
      .query({ q: 'graphql' })
      .set('x-user-email', userA)
      .expect(200);
    expect(res.body.results).toHaveLength(1);

    await request(app)
      .put(`/api/work-entries/${entryId}`)
      .set('x-user-email', userA)
      .send({ description: 'Migrated to protobuf service definitions' })
      .expect(200);

    res = await request(app)
      .get('/api/search')
      .query({ q: 'graphql' })
      .set('x-user-email', userA)
      .expect(200);
    expect(res.body.results).toHaveLength(0);

    res = await request(app)
      .get('/api/search')
      .query({ q: 'protobuf' })
      .set('x-user-email', userA)
      .expect(200);
    expect(res.body.results).toHaveLength(1);

    await request(app)
      .delete(`/api/work-entries/${entryId}`)
      .set('x-user-email', userA)
      .expect(200);

    res = await request(app)
      .get('/api/search')
      .query({ q: 'protobuf' })
      .set('x-user-email', userA)
      .expect(200);
    expect(res.body.results).toHaveLength(0);
  });

  it('enforces tenant isolation between users', async () => {
    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 4,
        date: '2026-01-16',
        description: 'Confidential merger acquisition audit'
      })
      .expect(201);

    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userB)
      .send({
        clientId,
        hours: 2,
        date: '2026-01-16',
        description: 'Routine weekly standup'
      })
      .expect(201);

    const resB = await request(app)
      .get('/api/search')
      .query({ q: 'Confidential merger' })
      .set('x-user-email', userB)
      .expect(200);
    expect(resB.body.results).toEqual([]);

    const resA = await request(app)
      .get('/api/search')
      .query({ q: 'Confidential merger' })
      .set('x-user-email', userA)
      .expect(200);
    expect(resA.body.results).toHaveLength(1);
  });

  it('handles malformed FTS5 queries safely without syntax errors', async () => {
    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 1,
        date: '2026-01-17',
        description: 'Fixed production cache invalidation bug'
      })
      .expect(201);

    const malformedQueries = [
      '',
      '   ',
      '"unbalanced quote',
      'AND OR NOT NEAR',
      '*** ^^^ ::: ((( ))) --- +++',
      'description:cache OR (bug*',
      '""'
    ];

    for (const q of malformedQueries) {
      const res = await request(app)
        .get('/api/search')
        .query({ q })
        .set('x-user-email', userA)
        .expect(200);
      expect(Array.isArray(res.body.results)).toBe(true);
    }
  });
});
