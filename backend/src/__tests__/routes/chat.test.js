const request = require('supertest');
const express = require('express');
const { initializeDatabase, closeDatabase, getDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');
const { runAgent } = require('../../agent/agent');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const chatRoutes = require('../../routes/chat');

jest.unmock('sqlite3');

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/clients', clientRoutes);
  app.use('/api/work-entries', workEntryRoutes);
  app.use('/api/chat', chatRoutes);
  app.use(errorHandler);
  return app;
}

function makeMockOpenAIClient(responseOrError) {
  const create = jest.fn(async () => {
    if (responseOrError instanceof Error) {
      throw responseOrError;
    }
    return responseOrError;
  });
  return { chat: { completions: { create } } };
}

describe('Privacy-Preserving Chat Agent & POST /api/chat', () => {
  let app;
  const userA = 'alice@example.com';
  const userB = 'bob@example.com';
  let acmeId;
  let globexId;

  beforeEach(async () => {
    await closeDatabase();
    await initializeDatabase();
    app = createTestApp();

    const acmeRes = await request(app)
      .post('/api/clients')
      .set('x-user-email', userA)
      .send({ name: 'Acme Corporation' })
      .expect(201);
    acmeId = acmeRes.body.client.id;

    const globexRes = await request(app)
      .post('/api/clients')
      .set('x-user-email', userA)
      .send({ name: 'Globex Industries' })
      .expect(201);
    globexId = globexRes.body.client.id;

    // Seed User A entries (with sensitive description)
    const e1 = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId: acmeId,
        hours: 5.5,
        date: '2026-03-01',
        description: 'SECRET_PROJECT_PHOENIX architecture review'
      })
      .expect(201);

    await request(app)
      .put(`/api/work-entries/${e1.body.workEntry.id}/category`)
      .set('x-user-email', userA)
      .send({ category: 'Research' })
      .expect(200);

    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userA)
      .send({
        clientId: globexId,
        hours: 3,
        date: '2026-03-05',
        description: 'Built billing webhook endpoint'
      })
      .expect(201);

    // Seed User B entry
    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', userB)
      .send({
        clientId: acmeId,
        hours: 9,
        date: '2026-03-02',
        description: 'Bob private deployment work'
      })
      .expect(201);
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('executes single-shot tool call locally and NEVER sends row data back to the LLM', async () => {
    const mockClient = makeMockOpenAIClient({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'search_entries',
                  arguments: JSON.stringify({ query: 'architecture' })
                }
              }
            ]
          }
        }
      ]
    });

    const db = getDatabase();
    const res = await runAgent(db, userA, 'Find my architecture entries', { client: mockClient });

    // Strictly single-shot: LLM called exactly ONCE
    expect(mockClient.chat.completions.create).toHaveBeenCalledTimes(1);

    // Verify no row data was ever sent in the LLM payload
    const sentPayload = JSON.stringify(mockClient.chat.completions.create.mock.calls[0][0]);
    expect(sentPayload).not.toContain('SECRET_PROJECT_PHOENIX');
    expect(sentPayload).not.toContain('Acme Corporation');
    expect(sentPayload).not.toContain('5.5');

    // Local results contain the matched entry
    expect(res.answer).toContain('Found 1 matching entry');
    expect(res.results).toHaveLength(1);
    expect(res.results[0].rows[0].Description).toContain('SECRET_PROJECT_PHOENIX');
  });

  it('enforces tenant scoping across aggregate_hours, list_entries, client_summary, and search_entries', async () => {
    const mockClient = makeMockOpenAIClient({
      choices: [
        {
          message: {
            role: 'assistant',
            tool_calls: [
              {
                id: 'c1',
                type: 'function',
                function: { name: 'aggregate_hours', arguments: JSON.stringify({ client_name: 'Acme' }) }
              },
              {
                id: 'c2',
                type: 'function',
                function: { name: 'list_entries', arguments: JSON.stringify({}) }
              },
              {
                id: 'c3',
                type: 'function',
                function: { name: 'client_summary', arguments: JSON.stringify({ client_name: 'Acme Corp' }) }
              },
              {
                id: 'c4',
                type: 'function',
                function: { name: 'search_entries', arguments: JSON.stringify({ query: 'SECRET_PROJECT_PHOENIX' }) }
              }
            ]
          }
        }
      ]
    });

    const db = getDatabase();
    const resB = await runAgent(db, userB, 'Summarize Acme and check Phoenix', { client: mockClient });

    // User B sees ONLY their own 9 hours on Acme, never Alice's 5.5 hours or SECRET_PROJECT_PHOENIX
    expect(resB.results).toHaveLength(4);
    expect(resB.results[0].data.totalHours).toBe(9);
    expect(resB.results[1].data.entries).toHaveLength(1);
    expect(resB.results[1].data.entries[0].description).toBe('Bob private deployment work');
    expect(resB.results[2].data.totalHours).toBe(9);
    expect(resB.results[2].data.clientName).toBe('Acme Corporation');
    expect(resB.results[3].data.entries).toHaveLength(0);
    expect(resB.results[3].rows).toEqual([]);
    expect(JSON.stringify(resB.results.map((r) => r.rows))).not.toContain('SECRET_PROJECT_PHOENIX');
  });

  it('gracefully falls back on malformed LLM output, unknown tools, and API errors', async () => {
    const db = getDatabase();

    // 1. Malformed JSON in tool arguments
    const badJsonClient = makeMockOpenAIClient({
      choices: [
        {
          message: {
            tool_calls: [
              { id: 'c1', type: 'function', function: { name: 'aggregate_hours', arguments: '{not-valid-json' } }
            ]
          }
        }
      ]
    });
    const r1 = await runAgent(db, userA, 'Total hours?', { client: badJsonClient });
    expect(r1.results).toEqual([]);
    expect(r1.answer).toMatch(/malformed|unrecognized/i);

    // 2. Unknown tool name
    const unknownToolClient = makeMockOpenAIClient({
      choices: [
        {
          message: {
            tool_calls: [
              { id: 'c1', type: 'function', function: { name: 'drop_all_tables', arguments: '{}' } }
            ]
          }
        }
      ]
    });
    const r2 = await runAgent(db, userA, 'Drop tables', { client: unknownToolClient });
    expect(r2.results).toEqual([]);
    expect(r2.answer).toMatch(/malformed|unrecognized/i);

    // 3. Empty choices
    const emptyClient = makeMockOpenAIClient({ choices: [] });
    const r3 = await runAgent(db, userA, 'Hello', { client: emptyClient });
    expect(r3.results).toEqual([]);
    expect(r3.answer).toMatch(/unusable/i);

    // 4. Network / API error
    const errorClient = makeMockOpenAIClient(new Error('Upstream 502'));
    const r4 = await runAgent(db, userA, 'Hello', { client: errorClient });
    expect(r4.results).toEqual([]);
    expect(r4.answer).toMatch(/could not reach/i);
  });

  it('POST /api/chat validates input, requires auth, and falls back gracefully without LLM_API_KEY', async () => {
    const originalKey = process.env.LLM_API_KEY;
    delete process.env.LLM_API_KEY;

    try {
      await request(app).post('/api/chat').send({ message: 'hi' }).expect(401);

      await request(app)
        .post('/api/chat')
        .set('x-user-email', userA)
        .send({ message: '   ' })
        .expect(400);

      const res = await request(app)
        .post('/api/chat')
        .set('x-user-email', userA)
        .send({ message: 'How many hours did I log?' })
        .expect(200);

      expect(res.body.answer).toMatch(/LLM_API_KEY/i);
      expect(res.body.results).toEqual([]);
    } finally {
      if (originalKey !== undefined) {
        process.env.LLM_API_KEY = originalKey;
      }
    }
  });

  it('supports date filters, category filters, fuzzy client matching, and missing-client fallbacks', async () => {
    const mockClient = makeMockOpenAIClient({
      choices: [
        {
          message: {
            role: 'assistant',
            tool_calls: [
              {
                id: 'f1',
                type: 'function',
                function: {
                  name: 'aggregate_hours',
                  arguments: JSON.stringify({
                    client_name: 'Acme Corporation',
                    date_from: '2026-03-01',
                    date_to: '2026-03-31'
                  })
                }
              },
              {
                id: 'f2',
                type: 'function',
                function: {
                  name: 'aggregate_hours',
                  arguments: JSON.stringify({
                    client_name: 'TotallyUnknownCorpXYZ',
                    date_from: '2026-02-30',
                    date_to: 'bad-date'
                  })
                }
              },
              {
                id: 'f3',
                type: 'function',
                function: {
                  name: 'list_entries',
                  arguments: JSON.stringify({
                    client_name: 'Acme Corporaton',
                    date_from: '2026-03-01',
                    date_to: '2026-03-31',
                    category: 'Research',
                    limit: 5
                  })
                }
              },
              {
                id: 'f4',
                type: 'function',
                function: {
                  name: 'list_entries',
                  arguments: JSON.stringify({ client_name: 'TotallyUnknownCorpXYZ' })
                }
              },
              {
                id: 'f5',
                type: 'function',
                function: {
                  name: 'client_summary',
                  arguments: JSON.stringify({ client_name: 'TotallyUnknownCorpXYZ' })
                }
              }
            ]
          }
        }
      ]
    });

    const db = getDatabase();
    const res = await runAgent(db, userA, 'Run detailed filters', { client: mockClient });

    expect(res.results).toHaveLength(5);
    expect(res.results[0].data.totalHours).toBe(5.5);
    expect(res.results[1].data.clientFound).toBe(false);
    expect(res.results[2].data.entries).toHaveLength(1);
    expect(res.results[2].data.clientName).toBe('Acme Corporation');
    expect(res.results[3].data.clientFound).toBe(false);
    expect(res.results[4].data.clientFound).toBe(false);
    expect(res.answer).toContain('No client matching');
  });

  it('handles direct assistant text responses without tool calls', async () => {
    const db = getDatabase();
    const textClient = makeMockOpenAIClient({
      choices: [{ message: { role: 'assistant', content: 'Please specify a client or date range.' } }]
    });
    const res = await runAgent(db, userA, 'What can you do?', { client: textClient });
    expect(res.answer).toBe('Please specify a client or date range.');
    expect(res.results).toEqual([]);
  });
});
