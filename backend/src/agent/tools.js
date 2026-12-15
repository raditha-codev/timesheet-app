const JaroWinklerDistance = require('natural/lib/natural/distance/jaro-winkler_distance');
const { workEntryDateColumn } = require('../database/workEntryDate');
const { searchWorkEntries } = require('../services/searchService');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'aggregate_hours',
      description: 'Sum logged hours and count work entries for the current user, optionally filtered by client name and/or date range.',
      parameters: {
        type: 'object',
        properties: {
          client_name: {
            type: 'string',
            description: 'Optional client name (fuzzy matched against available clients).'
          },
          date_from: {
            type: 'string',
            description: 'Optional inclusive start date in YYYY-MM-DD format.'
          },
          date_to: {
            type: 'string',
            description: 'Optional inclusive end date in YYYY-MM-DD format.'
          }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_entries',
      description: 'List work entries for the current user, optionally filtered by client name, date range, category, and limit.',
      parameters: {
        type: 'object',
        properties: {
          client_name: {
            type: 'string',
            description: 'Optional client name (fuzzy matched).'
          },
          date_from: {
            type: 'string',
            description: 'Optional inclusive start date in YYYY-MM-DD format.'
          },
          date_to: {
            type: 'string',
            description: 'Optional inclusive end date in YYYY-MM-DD format.'
          },
          category: {
            type: 'string',
            description: 'Optional category filter (Development, Meeting, Admin, Support, Research, Other).'
          },
          limit: {
            type: 'integer',
            description: 'Maximum number of entries to return (1-50, default 20).'
          }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'client_summary',
      description: 'Get a detailed summary of hours, entry count, date range, and category breakdown for a specific client.',
      parameters: {
        type: 'object',
        properties: {
          client_name: {
            type: 'string',
            description: 'Client name to summarize (fuzzy matched).'
          }
        },
        required: ['client_name'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_entries',
      description: 'Full-text search across the current user work entry descriptions using BM25 ranking.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search keywords to match against work entry descriptions.'
          },
          limit: {
            type: 'integer',
            description: 'Maximum number of results to return (1-50, default 20).'
          }
        },
        required: ['query'],
        additionalProperties: false
      }
    }
  }
];

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function sanitizeDate(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!DATE_RE.test(trimmed)) {
    return null;
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    return null;
  }
  return trimmed;
}

function clampLimit(value) {
  const num = Number.parseInt(value, 10);
  if (Number.isNaN(num)) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(num, 1), MAX_LIMIT);
}

function collectMatchingClientGroup(clients, matchedClient) {
  const targetName = matchedClient.name.trim().toLowerCase();
  const group = clients.filter((c) => c.name.trim().toLowerCase() === targetName);
  return {
    ...matchedClient,
    ids: group.map((c) => c.id)
  };
}

/**
 * Fuzzy-matches a client name against the shared clients table without interpolating SQL.
 * Returns the matched client plus all client IDs sharing that normalized name.
 */
async function resolveClientByName(db, clientName) {
  if (typeof clientName !== 'string' || !clientName.trim()) {
    return null;
  }

  const needle = clientName.trim().toLowerCase();
  const clients = await dbAll(db, 'SELECT id, name, department FROM clients ORDER BY id ASC');
  if (clients.length === 0) {
    return null;
  }

  // 1. Exact case-insensitive match
  const exact = clients.find((c) => c.name.trim().toLowerCase() === needle);
  if (exact) {
    return collectMatchingClientGroup(clients, exact);
  }

  // 2. Substring match (prefer shortest client name containing needle, or needle containing client name)
  const substringMatches = clients.filter((c) => {
    const lower = c.name.trim().toLowerCase();
    return lower.includes(needle) || needle.includes(lower);
  });
  if (substringMatches.length > 0) {
    substringMatches.sort((a, b) => a.name.length - b.name.length);
    return collectMatchingClientGroup(clients, substringMatches[0]);
  }

  // 3. Jaro-Winkler fuzzy match
  let best = null;
  let bestScore = 0;
  for (const client of clients) {
    const score = JaroWinklerDistance(needle, client.name.trim().toLowerCase());
    if (score > bestScore) {
      bestScore = score;
      best = client;
    }
  }

  return bestScore >= 0.75 ? collectMatchingClientGroup(clients, best) : null;
}

async function execAggregateHours(db, userEmail, args = {}) {
  const dateFrom = sanitizeDate(args.date_from);
  const dateTo = sanitizeDate(args.date_to);
  let resolvedClient = null;

  if (typeof args.client_name === 'string' && args.client_name.trim()) {
    resolvedClient = await resolveClientByName(db, args.client_name);
    if (!resolvedClient) {
      return {
        tool: 'aggregate_hours',
        args: { client_name: args.client_name, date_from: dateFrom, date_to: dateTo },
        data: {
          clientFound: false,
          requestedClient: args.client_name,
          totalHours: 0,
          entryCount: 0,
          byClient: []
        },
        columns: ['Client', 'Hours', 'Entries'],
        rows: []
      };
    }
  }

  const conditions = ['we.user_email = ?'];
  const params = [userEmail];

  if (resolvedClient) {
    const placeholders = resolvedClient.ids.map(() => '?').join(', ');
    conditions.push(`we.client_id IN (${placeholders})`);
    params.push(...resolvedClient.ids);
  }
  if (dateFrom) {
    conditions.push('we.date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    conditions.push('we.date <= ?');
    params.push(dateTo);
  }

  const whereClause = conditions.join(' AND ');

  const byClient = await dbAll(
    db,
    `SELECT c.name AS client_name,
            ROUND(COALESCE(SUM(we.hours), 0), 2) AS total_hours,
            COUNT(we.id) AS entry_count
     FROM work_entries we
     JOIN clients c ON we.client_id = c.id
     WHERE ${whereClause}
     GROUP BY c.id, c.name
     ORDER BY total_hours DESC, c.name ASC`,
    params
  );

  const totalHours = Number(
    byClient.reduce((sum, row) => sum + Number(row.total_hours || 0), 0).toFixed(2)
  );
  const entryCount = byClient.reduce((sum, row) => sum + Number(row.entry_count || 0), 0);

  return {
    tool: 'aggregate_hours',
    args: {
      client_name: resolvedClient ? resolvedClient.name : null,
      date_from: dateFrom,
      date_to: dateTo
    },
    data: {
      clientFound: true,
      clientName: resolvedClient ? resolvedClient.name : null,
      totalHours,
      entryCount,
      byClient
    },
    columns: ['Client', 'Hours', 'Entries'],
    rows: byClient.map((row) => ({
      Client: row.client_name,
      Hours: Number(row.total_hours),
      Entries: Number(row.entry_count)
    }))
  };
}

async function execListEntries(db, userEmail, args = {}) {
  const dateFrom = sanitizeDate(args.date_from);
  const dateTo = sanitizeDate(args.date_to);
  const limit = clampLimit(args.limit);
  const category = typeof args.category === 'string' && args.category.trim()
    ? args.category.trim().toLowerCase()
    : null;
  let resolvedClient = null;

  if (typeof args.client_name === 'string' && args.client_name.trim()) {
    resolvedClient = await resolveClientByName(db, args.client_name);
    if (!resolvedClient) {
      return {
        tool: 'list_entries',
        args: { client_name: args.client_name, date_from: dateFrom, date_to: dateTo, category, limit },
        data: { clientFound: false, requestedClient: args.client_name, entries: [] },
        columns: ['Date', 'Client', 'Hours', 'Category', 'Description'],
        rows: []
      };
    }
  }

  const conditions = ['we.user_email = ?'];
  const params = [userEmail];

  if (resolvedClient) {
    const placeholders = resolvedClient.ids.map(() => '?').join(', ');
    conditions.push(`we.client_id IN (${placeholders})`);
    params.push(...resolvedClient.ids);
  }
  if (dateFrom) {
    conditions.push('we.date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    conditions.push('we.date <= ?');
    params.push(dateTo);
  }
  if (category) {
    conditions.push('LOWER(we.category) = ?');
    params.push(category);
  }

  params.push(limit);

  const entries = await dbAll(
    db,
    `SELECT we.id, we.client_id, c.name AS client_name, we.hours, we.description,
            ${workEntryDateColumn}, we.category
     FROM work_entries we
     JOIN clients c ON we.client_id = c.id
     WHERE ${conditions.join(' AND ')}
     ORDER BY we.date DESC, we.created_at DESC
     LIMIT ?`,
    params
  );

  return {
    tool: 'list_entries',
    args: {
      client_name: resolvedClient ? resolvedClient.name : null,
      date_from: dateFrom,
      date_to: dateTo,
      category,
      limit
    },
    data: {
      clientFound: true,
      clientName: resolvedClient ? resolvedClient.name : null,
      entries
    },
    columns: ['Date', 'Client', 'Hours', 'Category', 'Description'],
    rows: entries.map((e) => ({
      Date: e.date,
      Client: e.client_name,
      Hours: Number(e.hours),
      Category: e.category || '-',
      Description: e.description || ''
    }))
  };
}

async function execClientSummary(db, userEmail, args = {}) {
  const requestedName = typeof args.client_name === 'string' ? args.client_name.trim() : '';
  const resolvedClient = await resolveClientByName(db, requestedName);

  if (!resolvedClient) {
    return {
      tool: 'client_summary',
      args: { client_name: requestedName },
      data: {
        clientFound: false,
        requestedClient: requestedName,
        totalHours: 0,
        entryCount: 0,
        firstDate: null,
        lastDate: null,
        byCategory: []
      },
      columns: ['Category', 'Hours', 'Entries'],
      rows: []
    };
  }

  const clientPlaceholders = resolvedClient.ids.map(() => '?').join(', ');
  const clientParams = [userEmail, ...resolvedClient.ids];

  const totals = await dbGet(
    db,
    `SELECT ROUND(COALESCE(SUM(we.hours), 0), 2) AS total_hours,
            COUNT(we.id) AS entry_count,
            MIN(we.date) AS first_date,
            MAX(we.date) AS last_date
     FROM work_entries we
     WHERE we.user_email = ? AND we.client_id IN (${clientPlaceholders})`,
    clientParams
  );

  const rawByCategory = await dbAll(
    db,
    `SELECT LOWER(COALESCE(NULLIF(TRIM(we.category), ''), 'uncategorized')) AS category_key,
            ROUND(COALESCE(SUM(we.hours), 0), 2) AS total_hours,
            COUNT(we.id) AS entry_count
     FROM work_entries we
     WHERE we.user_email = ? AND we.client_id IN (${clientPlaceholders})
     GROUP BY LOWER(COALESCE(NULLIF(TRIM(we.category), ''), 'uncategorized'))
     ORDER BY total_hours DESC, category_key ASC`,
    clientParams
  );

  const byCategory = rawByCategory.map((row) => ({
    category: row.category_key.charAt(0).toUpperCase() + row.category_key.slice(1),
    total_hours: row.total_hours,
    entry_count: row.entry_count
  }));

  return {
    tool: 'client_summary',
    args: { client_name: resolvedClient.name },
    data: {
      clientFound: true,
      clientName: resolvedClient.name,
      department: resolvedClient.department || null,
      totalHours: Number(totals?.total_hours || 0),
      entryCount: Number(totals?.entry_count || 0),
      firstDate: totals?.first_date || null,
      lastDate: totals?.last_date || null,
      byCategory
    },
    columns: ['Category', 'Hours', 'Entries'],
    rows: byCategory.map((row) => ({
      Category: row.category,
      Hours: Number(row.total_hours),
      Entries: Number(row.entry_count)
    }))
  };
}

async function execSearchEntries(db, userEmail, args = {}) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const limit = clampLimit(args.limit);
  const entries = await searchWorkEntries(db, userEmail, query, limit);

  return {
    tool: 'search_entries',
    args: { query, limit },
    data: { query, entries },
    columns: ['Date', 'Client', 'Hours', 'Category', 'Description'],
    rows: entries.map((e) => ({
      Date: e.date,
      Client: e.client_name,
      Hours: Number(e.hours),
      Category: e.category || '-',
      Description: e.description || ''
    }))
  };
}

const EXECUTORS = {
  aggregate_hours: execAggregateHours,
  list_entries: execListEntries,
  client_summary: execClientSummary,
  search_entries: execSearchEntries
};

async function executeTool(db, userEmail, toolName, args) {
  const executor = EXECUTORS[toolName];
  if (!executor) {
    return null;
  }
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  return executor(db, userEmail, safeArgs);
}

module.exports = {
  TOOL_DEFINITIONS,
  EXECUTORS,
  resolveClientByName,
  executeTool
};
