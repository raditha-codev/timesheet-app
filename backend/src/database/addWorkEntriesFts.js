// Adds FTS5 full-text search index over work_entries.description with sync triggers and backfill.
// Uses IF NOT EXISTS and FTS5 'rebuild' so the migration is safe to re-apply.
module.exports = {
  version: 7,
  name: 'add_work_entries_fts',
  sql: `
      CREATE VIRTUAL TABLE IF NOT EXISTS work_entries_fts USING fts5(
        description,
        content='work_entries',
        content_rowid='id'
      );

      CREATE TRIGGER IF NOT EXISTS work_entries_fts_ai AFTER INSERT ON work_entries BEGIN
        INSERT INTO work_entries_fts(rowid, description) VALUES (new.id, new.description);
      END;

      CREATE TRIGGER IF NOT EXISTS work_entries_fts_ad AFTER DELETE ON work_entries BEGIN
        INSERT INTO work_entries_fts(work_entries_fts, rowid, description)
        VALUES ('delete', old.id, old.description);
      END;

      CREATE TRIGGER IF NOT EXISTS work_entries_fts_au AFTER UPDATE OF description ON work_entries BEGIN
        INSERT INTO work_entries_fts(work_entries_fts, rowid, description)
        VALUES ('delete', old.id, old.description);
        INSERT INTO work_entries_fts(rowid, description) VALUES (new.id, new.description);
      END;

      INSERT INTO work_entries_fts(work_entries_fts) VALUES ('rebuild');
  `
};
