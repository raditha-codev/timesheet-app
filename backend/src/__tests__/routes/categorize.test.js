const request = require('supertest');
const express = require('express');
const { initializeDatabase, closeDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');
const { clearCache } = require('../../services/categorizer');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const categorizeRoutes = require('../../routes/categorize');

jest.unmock('sqlite3');

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/clients', clientRoutes);
  app.use('/api/work-entries', workEntryRoutes);
  app.use('/api/categorize', categorizeRoutes);
  app.use(errorHandler);
  return app;
}

describe('Categorization Routes (POST /api/categorize & PUT /api/work-entries/:id/category)', () => {
  let app;
  const userA = 'alice@example.com';
  const userB = 'bob@example.com';
  let clientId;

  beforeEach(async () => {
    clearCache();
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

  it('uses cold-start keyword-rule fallback when user has fewer than 10 labeled entries', async () => {
    const cases = [
      { description: 'Implemented REST API endpoint and unit tests', expected: 'Development' },
      { description: 'Weekly sprint standup and client demo call', expected: 'Meeting' },
      { description: 'Prepared monthly invoice and expense paperwork', expected: 'Admin' },
      { description: 'Triaged customer support ticket during on-call incident', expected: 'Support' },
      { description: 'Architecture spike and benchmark prototype evaluation', expected: 'Research' },
      { description: 'Miscellaneous errands', expected: 'Other' }
    ];

    for (const { description, expected } of cases) {
      const res = await request(app)
        .post('/api/categorize')
        .set('x-user-email', userA)
        .send({ description })
        .expect(200);

      expect(res.body.category).toBe(expected);
      expect(res.body.source).toBe('rules');
      expect(res.body.confidence).toBeGreaterThan(0);
      expect(res.body.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('trains a per-user Naive Bayes classifier once 10+ labeled entries exist and isolates users', async () => {
    // Seed 6 custom-jargon entries labeled Research and 6 labeled Admin (12 total >= 10)
    const trainingSamples = [
      { description: 'zephyr quantum lattice telemetry sweep', category: 'Research' },
      { description: 'zephyr quantum spectral calibration pass', category: 'Research' },
      { description: 'zephyr lattice harmonic measurement', category: 'Research' },
      { description: 'quantum telemetry drift inspection', category: 'Research' },
      { description: 'zephyr spectral probe analysis', category: 'Research' },
      { description: 'quantum lattice baseline recording', category: 'Research' },
      { description: 'quarterly ledger reconciliation signoff', category: 'Admin' },
      { description: 'ledger voucher compliance filing', category: 'Admin' },
      { description: 'vendor ledger remittance batch', category: 'Admin' },
      { description: 'monthly voucher signoff binder', category: 'Admin' },
      { description: 'remittance ledger archival checklist', category: 'Admin' },
      { description: 'compliance voucher ledger review', category: 'Admin' }
    ];

    for (const [idx, sample] of trainingSamples.entries()) {
      const created = await request(app)
        .post('/api/work-entries')
        .set('x-user-email', userA)
        .send({
          clientId,
          hours: 1,
          date: `2026-01-${String(idx + 1).padStart(2, '0')}`,
          description: sample.description
        })
        .expect(201);

      await request(app)
        .put(`/api/work-entries/${created.body.workEntry.id}/category`)
        .set('x-user-email', userA)
        .send({ category: sample.category })
        .expect(200);
    }

    // User A now uses trained classifier and recognizes "zephyr quantum lattice" as Research
    const resA = await request(app)
      .post('/api/categorize')
      .set('x-user-email', userA)
      .send({ description: 'zephyr quantum lattice calibration' })
      .expect(200);

    expect(resA.body.source).toBe('classifier');
    expect(resA.body.category).toBe('Research');
    expect(resA.body.confidence).toBeGreaterThan(0.5);

    // User B still has 0 labeled entries → falls back to rules ('Other' for unknown jargon)
    const resB = await request(app)
      .post('/api/categorize')
      .set('x-user-email', userB)
      .send({ description: 'zephyr quantum lattice calibration' })
      .expect(200);

    expect(resB.body.source).toBe('rules');
    expect(resB.body.category).toBe('Other');
  });

  it('supports POST /api/categorize by entry_id and enforces tenant isolation', async () => {
    const created = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 2,
        date: '2026-02-01',
        description: 'Fixed backend database migration bug'
      })
      .expect(201);

    const entryId = created.body.workEntry.id;

    const resA = await request(app)
      .post('/api/categorize')
      .set('x-user-email', userA)
      .send({ entry_id: entryId })
      .expect(200);
    expect(resA.body.category).toBe('Development');
    expect(resA.body.entry_id).toBe(entryId);

    // User B cannot categorize User A's entry
    await request(app)
      .post('/api/categorize')
      .set('x-user-email', userB)
      .send({ entry_id: entryId })
      .expect(404);

    // User B cannot update User A's entry category
    await request(app)
      .put(`/api/work-entries/${entryId}/category`)
      .set('x-user-email', userB)
      .send({ category: 'Admin' })
      .expect(404);
  });

  it('validates request payloads and returns 400 on invalid inputs', async () => {
    await request(app)
      .post('/api/categorize')
      .set('x-user-email', userA)
      .send({})
      .expect(400);

    const created = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId,
        hours: 1,
        date: '2026-02-02',
        description: 'Some work'
      })
      .expect(201);

    await request(app)
      .put(`/api/work-entries/${created.body.workEntry.id}/category`)
      .set('x-user-email', userA)
      .send({ category: 'NotAValidCategory' })
      .expect(400);
  });
});
