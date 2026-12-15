const { workEntryDateColumn } = require('../database/workEntryDate');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * Escapes arbitrary user input into a safe FTS5 MATCH expression.
 * Splits on non-word characters (preserving Unicode letters/digits) and wraps
 * each token in double quotes so FTS5 operators (AND, OR, NOT, NEAR, *, ^, :, etc.)
 * and unbalanced quotes can never trigger syntax errors.
 */
function sanitizeFtsQuery(rawQuery) {
  if (typeof rawQuery !== 'string') {
    return null;
  }

  const tokens = rawQuery
    .normalize('NFC')
    .trim()
    .match(/[\p{L}\p{M}\p{N}_]+/gu);

  if (!tokens || tokens.length === 0) {
    return null;
  }

  return tokens
    .slice(0, 32)
    .map((token) => `"${token.replace(/"/g, '""')}"`)
    .join(' ');
}

function searchWorkEntries(db, userEmail, rawQuery, limit = DEFAULT_LIMIT) {
  const sanitized = sanitizeFtsQuery(rawQuery);
  if (!sanitized) {
    return Promise.resolve([]);
  }

  const safeLimit = Math.min(
    Math.max(Number.parseInt(limit, 10) || DEFAULT_LIMIT, 1),
    MAX_LIMIT
  );

  const sql = `
    SELECT we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
           we.category, we.summary, we.created_at, we.updated_at,
           c.name AS client_name,
           bm25(work_entries_fts) AS rank
    FROM work_entries_fts
    JOIN work_entries we ON we.id = work_entries_fts.rowid
    JOIN clients c ON we.client_id = c.id
    WHERE work_entries_fts MATCH ?
      AND we.user_email = ?
    ORDER BY rank ASC, we.date DESC, we.created_at DESC
    LIMIT ?
  `;

  return new Promise((resolve, reject) => {
    db.all(sql, [sanitized, userEmail, safeLimit], (err, rows) => {
      if (err) {
        return reject(err);
      }
      resolve(rows || []);
    });
  });
}

module.exports = {
  sanitizeFtsQuery,
  searchWorkEntries,
  DEFAULT_LIMIT,
  MAX_LIMIT
};
