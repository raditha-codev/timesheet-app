const express = require('express');
const rateLimit = require('express-rate-limit');
const { getDatabase } = require('../database/init');
const { workEntryDateColumn } = require('../database/workEntryDate');
const { authenticateUser } = require('../middleware/auth');
const { workEntrySchema, updateWorkEntrySchema, duplicateWorkEntrySchema, updateCategorySchema } = require('../validation/schemas');
const { categorizeEntry } = require('../services/llmCategorizer');
const { invalidateUserCache } = require('../services/categorizer');

const router = express.Router();

// All routes require authentication
router.use(authenticateUser);

const workEntryColumns = `we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
       we.category, we.summary, we.created_at, we.updated_at, c.name as client_name`;

// Per-user limit on LLM calls; keyed by req.userEmail, so it must run after authenticateUser
const categorizeLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  keyGenerator: (req) => req.userEmail,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many categorization requests: limit is 10 per minute, please try again shortly' }
});

// Get all work entries for authenticated user (with optional client filter)
router.get('/', (req, res) => {
  const { clientId } = req.query;
  const db = getDatabase();
  
  let query = `
    SELECT we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
           we.category, we.summary, we.created_at, we.updated_at, c.name as client_name
    FROM work_entries we
    JOIN clients c ON we.client_id = c.id
    WHERE we.user_email = ?
  `;
  
  const params = [req.userEmail];
  
  if (clientId) {
    const clientIdNum = Number.parseInt(clientId);
    if (Number.isNaN(clientIdNum)) {
      return res.status(400).json({ error: 'Invalid client ID' });
    }
    query += ' AND we.client_id = ?';
    params.push(clientIdNum);
  }
  
  query += ' ORDER BY date DESC, we.created_at DESC';
  
  db.all(query, params, (err, rows) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
    
    res.json({ workEntries: rows });
  });
});

// Get specific work entry
router.get('/:id', (req, res) => {
  const workEntryId = Number.parseInt(req.params.id);
  
  if (Number.isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }
  
  const db = getDatabase();
  
  db.get(
    `SELECT we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
            we.category, we.summary, we.created_at, we.updated_at, c.name as client_name
     FROM work_entries we
     JOIN clients c ON we.client_id = c.id
     WHERE we.id = ? AND we.user_email = ?`,
    [workEntryId, req.userEmail],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Work entry not found' });
      }
      
      res.json({ workEntry: row });
    }
  );
});

// Create new work entry
router.post('/', (req, res, next) => {
  try {
    const { error, value } = workEntrySchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { clientId, hours, description, date } = value;
    const db = getDatabase();

    // Verify the shared client exists
    db.get(
      'SELECT id, archived_at FROM clients WHERE id = ?',
      [clientId],
      (err, row) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(400).json({ error: 'Client not found' });
        }

        if (row.archived_at) {
          return res.status(400).json({ error: 'Client is archived' });
        }

        // Create work entry
        db.run(
          `INSERT INTO work_entries (client_id, user_email, hours, description, date)
           SELECT ?, ?, ?, ?, ?
           FROM clients
           WHERE id = ? AND archived_at IS NULL`,
          [clientId, req.userEmail, hours, description || null, date, clientId],
          function(err) {
            if (err) {
              console.error('Database error:', err);
              return res.status(500).json({ error: 'Failed to create work entry' });
            }

            if (this.changes === 0) {
              return res.status(400).json({ error: 'Client is archived' });
            }

            // Return the created work entry with client name
            db.get(
              `SELECT we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
                      we.category, we.summary, we.created_at, we.updated_at, c.name as client_name
               FROM work_entries we
               JOIN clients c ON we.client_id = c.id
               WHERE we.id = ? AND we.user_email = ?`,
              [this.lastID, req.userEmail],
              (err, row) => {
                if (err) {
                  console.error('Database error:', err);
                  return res.status(500).json({ error: 'Work entry created but failed to retrieve' });
                }

                res.status(201).json({
                  message: 'Work entry created successfully',
                  workEntry: row
                });
              }
            );
          }
        );
      }
    );
  } catch (error) {
    next(error);
  }
});

// Duplicate a work entry onto today's date (or an explicitly provided local date)
router.post('/:id/duplicate', (req, res, next) => {
  const { error, value } = duplicateWorkEntrySchema.validate(req.body || {});
  if (error) {
    return next(error);
  }

  const workEntryId = Number.parseInt(req.params.id);

  if (Number.isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }

  const db = getDatabase();
  const now = new Date();
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const today = value.date || localToday;

  // Scope the lookup by user so another user's entry returns the same
  // 404 as a missing one, preventing ID enumeration
  db.get(
    'SELECT id, client_id, hours, description FROM work_entries WHERE id = ? AND user_email = ?',
    [workEntryId, req.userEmail],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!row) {
        return res.status(404).json({ error: 'Work entry not found' });
      }

      // A duplicate is a new assignment to the client, so mirror the archived-client
      // guard from POST /: archived clients reject new work entries.
      db.get(
        'SELECT id, archived_at FROM clients WHERE id = ?',
        [row.client_id],
        (err, clientRow) => {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Internal server error' });
          }

          if (!clientRow) {
            return res.status(400).json({ error: 'Client not found' });
          }

          if (clientRow.archived_at) {
            return res.status(400).json({ error: 'Client is archived' });
          }

          db.run(
            `INSERT INTO work_entries (client_id, user_email, hours, description, date)
             SELECT ?, ?, ?, ?, ?
             FROM clients
             WHERE id = ? AND archived_at IS NULL`,
            [row.client_id, req.userEmail, row.hours, row.description, today, row.client_id],
            function(err) {
              if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ error: 'Failed to duplicate work entry' });
              }

              if (this.changes === 0) {
                return res.status(400).json({ error: 'Client is archived' });
              }

              // Return the duplicated work entry with client name
              db.get(
                `SELECT we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
                        we.category, we.summary, we.created_at, we.updated_at, c.name as client_name
                 FROM work_entries we
                 JOIN clients c ON we.client_id = c.id
                 WHERE we.id = ? AND we.user_email = ?`,
                [this.lastID, req.userEmail],
                (err, newRow) => {
                  if (err) {
                    console.error('Database error:', err);
                    return res.status(500).json({ error: 'Work entry duplicated but failed to retrieve' });
                  }

                  res.status(201).json({
                    message: 'Work entry duplicated successfully',
                    workEntry: newRow
                  });
                }
              );
            }
          );
        }
      );
    }
  );
});

// Categorize and summarize a work entry with the configured LLM (falls back when unavailable)
router.post('/:id/categorize', categorizeLimiter, (req, res, next) => {
  const workEntryId = Number.parseInt(req.params.id);

  if (Number.isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }

  const db = getDatabase();

  db.get(
    `SELECT ${workEntryColumns}
     FROM work_entries we
     JOIN clients c ON we.client_id = c.id
     WHERE we.id = ? AND we.user_email = ?`,
    [workEntryId, req.userEmail],
    (err, entry) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!entry) {
        return res.status(404).json({ error: 'Work entry not found' });
      }

      const hasDescription = typeof entry.description === 'string' && entry.description.trim() !== '';
      const categorization = hasDescription
        ? categorizeEntry({
          description: entry.description,
          clientName: entry.client_name,
          hours: entry.hours,
          date: entry.date
        })
        : Promise.resolve({ category: 'other', summary: entry.description ?? null, source: 'fallback' });

      categorization
        .then(({ category, summary, source }) => {
          const isFallback = source === 'fallback';
          const sendEntry = (keptExisting) => db.get(
            `SELECT ${workEntryColumns}
             FROM work_entries we
             JOIN clients c ON we.client_id = c.id
             WHERE we.id = ? AND we.user_email = ?`,
            [workEntryId, req.userEmail],
            (err, row) => {
              if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ error: 'Work entry categorized but failed to retrieve' });
              }
              if (!row) {
                return res.status(404).json({ error: 'Work entry not found' });
              }

              res.json(keptExisting
                ? { workEntry: row, category: row.category, summary: row.summary, source, keptExisting }
                : { workEntry: row, category, summary, source, keptExisting });
            }
          );

          // Only save if the description is unchanged since it was sent to the LLM,
          // and never let a fallback overwrite an entry that is already categorized.
          const updateSql = isFallback
            ? 'UPDATE work_entries SET category = ?, summary = ? WHERE id = ? AND user_email = ? AND description IS ? AND category IS NULL'
            : 'UPDATE work_entries SET category = ?, summary = ? WHERE id = ? AND user_email = ? AND description IS ?';
          db.run(
            updateSql,
            [category, summary, workEntryId, req.userEmail, entry.description],
            function(err) {
              if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ error: 'Failed to save categorization' });
              }

              if (this.changes === 0) {
                return db.get(
                  'SELECT description, category FROM work_entries WHERE id = ? AND user_email = ?',
                  [workEntryId, req.userEmail],
                  (err, current) => {
                    if (err) {
                      console.error('Database error:', err);
                      return res.status(500).json({ error: 'Failed to save categorization' });
                    }
                    if (!current) {
                      return res.status(404).json({ error: 'Work entry not found' });
                    }
                    if (isFallback && current.description === entry.description && current.category !== null) {
                      return sendEntry(true);
                    }
                    res.status(409).json({
                      error: 'Work entry was edited during categorization; please categorize it again'
                    });
                  }
                );
              }

              invalidateUserCache(req.userEmail);
              sendEntry(false);
            }
          );
        })
        .catch(next);
    }
  );
});

// Update work entry
router.put('/:id', (req, res, next) => {
  try {
    const workEntryId = Number.parseInt(req.params.id);
    
    if (Number.isNaN(workEntryId)) {
      return res.status(400).json({ error: 'Invalid work entry ID' });
    }

    const { error, value } = updateWorkEntrySchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const db = getDatabase();

    // Check if work entry exists and belongs to user
    db.get(
      'SELECT id, client_id FROM work_entries WHERE id = ? AND user_email = ?',
      [workEntryId, req.userEmail],
      (err, row) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(404).json({ error: 'Work entry not found' });
        }

        // If clientId is being updated, verify the shared client exists
        if (value.clientId) {
          db.get(
            'SELECT id, archived_at FROM clients WHERE id = ?',
            [value.clientId],
            (err, clientRow) => {
              if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ error: 'Internal server error' });
              }

              if (!clientRow) {
                return res.status(400).json({ error: 'Client not found' });
              }

              if (clientRow.archived_at && value.clientId !== row.client_id) {
                return res.status(400).json({ error: 'Client is archived' });
              }

              performUpdate();
            }
          );
        } else {
          performUpdate();
        }

        function performUpdate() {
          // Build update query dynamically
          const updates = [];
          const values = [];

          if (value.clientId !== undefined) {
            updates.push('client_id = ?');
            values.push(value.clientId);
          }

          if (value.hours !== undefined) {
            updates.push('hours = ?');
            values.push(value.hours);
          }

          if (value.description !== undefined) {
            // A changed description invalidates its categorization (RHS sees the old row).
            updates.push(
              'category = CASE WHEN description IS ? THEN category ELSE NULL END',
              'summary = CASE WHEN description IS ? THEN summary ELSE NULL END',
              'description = ?'
            );
            values.push(value.description || null, value.description || null, value.description || null);
          }

          if (value.date !== undefined) {
            updates.push('date = ?');
            values.push(value.date);
          }

          updates.push('updated_at = CURRENT_TIMESTAMP');
          values.push(workEntryId, req.userEmail);

          let query = `UPDATE work_entries SET ${updates.join(', ')} WHERE id = ? AND user_email = ?`;
          if (value.clientId !== undefined) {
            query += ` AND (? = work_entries.client_id OR EXISTS (
              SELECT 1 FROM clients WHERE clients.id = ? AND clients.archived_at IS NULL
            ))`;
            values.push(value.clientId, value.clientId);
          }

          db.run(query, values, function(err) {
            if (err) {
              console.error('Database error:', err);
              return res.status(500).json({ error: 'Failed to update work entry' });
            }

            if (value.clientId !== undefined && this.changes === 0) {
              return res.status(400).json({ error: 'Client is archived' });
            }

            if (value.description !== undefined) {
              invalidateUserCache(req.userEmail);
            }

            // Return updated work entry with client name
            db.get(
              `SELECT we.id, we.client_id, we.hours, we.description, ${workEntryDateColumn},
                      we.category, we.summary, we.created_at, we.updated_at, c.name as client_name
               FROM work_entries we
               JOIN clients c ON we.client_id = c.id
               WHERE we.id = ? AND we.user_email = ?`,
              [workEntryId, req.userEmail],
              (err, row) => {
                if (err) {
                  console.error('Database error:', err);
                  return res.status(500).json({ error: 'Work entry updated but failed to retrieve' });
                }

                res.json({
                  message: 'Work entry updated successfully',
                  workEntry: row
                });
              }
            );
          });
        }
      }
    );
  } catch (error) {
    next(error);
  }
});

// Delete work entry
router.delete('/:id', (req, res) => {
  const workEntryId = Number.parseInt(req.params.id);
  
  if (Number.isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }
  
  const db = getDatabase();
  
  // Check if work entry exists and belongs to user
  db.get(
    'SELECT id FROM work_entries WHERE id = ? AND user_email = ?',
    [workEntryId, req.userEmail],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Work entry not found' });
      }
      
      // Delete work entry
      db.run(
        'DELETE FROM work_entries WHERE id = ? AND user_email = ?',
        [workEntryId, req.userEmail],
        function(err) {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Failed to delete work entry' });
          }
          
          invalidateUserCache(req.userEmail);
          res.json({ message: 'Work entry deleted successfully' });
        }
      );
    }
  );
});

// Accept or override a work entry's category (feeds per-user Naive Bayes classifier)
router.put('/:id/category', (req, res, next) => {
  const workEntryId = Number.parseInt(req.params.id, 10);
  if (Number.isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }

  const { error, value } = updateCategorySchema.validate(req.body);
  if (error) {
    return next(error);
  }

  const db = getDatabase();
  db.run(
    `UPDATE work_entries
     SET category = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND user_email = ?`,
    [value.category, workEntryId, req.userEmail],
    function(err) {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Failed to update category' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'Work entry not found' });
      }

      invalidateUserCache(req.userEmail);

      db.get(
        `SELECT ${workEntryColumns}
         FROM work_entries we
         JOIN clients c ON we.client_id = c.id
         WHERE we.id = ? AND we.user_email = ?`,
        [workEntryId, req.userEmail],
        (getErr, row) => {
          if (getErr) {
            console.error('Database error:', getErr);
            return res.status(500).json({ error: 'Category updated but failed to retrieve work entry' });
          }

          return res.json({
            message: 'Category updated successfully',
            workEntry: row
          });
        }
      );
    }
  );
});

module.exports = router;
