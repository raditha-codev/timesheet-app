const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { clientSchema, updateClientSchema } = require('../validation/schemas');

const router = express.Router();

const CLIENT_SELECT = 'SELECT id, name, description, department, email, archived_at, created_at, updated_at FROM clients';

// All routes require authentication
router.use(authenticateUser);

// Get all shared clients, excluding archived clients unless requested
router.get('/', (req, res) => {
  const db = getDatabase();
  const includeArchived = req.query.includeArchived === 'true';
  const query = includeArchived
    ? `${CLIENT_SELECT} ORDER BY name`
    : `${CLIENT_SELECT} WHERE archived_at IS NULL ORDER BY name`;

  db.all(query, [], (err, rows) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }

    res.json({ clients: rows });
  });
});

// Get specific client, including archived clients for historical data and restoration
router.get('/:id', (req, res) => {
  const clientId = Number.parseInt(req.params.id);

  if (Number.isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }

  const db = getDatabase();

  db.get(
    `${CLIENT_SELECT} WHERE id = ?`,
    [clientId],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!row) {
        return res.status(404).json({ error: 'Client not found' });
      }

      res.json({ client: row });
    }
  );
});

// Create new client
router.post('/', (req, res, next) => {
  try {
    const { error, value } = clientSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { name, description, department, email } = value;
    const db = getDatabase();

    db.run(
      'INSERT INTO clients (name, description, department, email, created_by) VALUES (?, ?, ?, ?, ?)',
      [name, description || null, department || null, email || null, req.userEmail],
      function(err) {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Failed to create client' });
        }

        // Return the created client
        db.get(
          `${CLIENT_SELECT} WHERE id = ?`,
          [this.lastID],
          (err, row) => {
            if (err) {
              console.error('Database error:', err);
              return res.status(500).json({ error: 'Client created but failed to retrieve' });
            }

            res.status(201).json({
              message: 'Client created successfully',
              client: row
            });
          }
        );
      }
    );
  } catch (error) {
    next(error);
  }
});

// Update client
router.put('/:id', (req, res, next) => {
  try {
    const clientId = Number.parseInt(req.params.id);

    if (Number.isNaN(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID' });
    }

    const { error, value } = updateClientSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const db = getDatabase();

    // Check if client exists
    db.get(
      'SELECT id FROM clients WHERE id = ?',
      [clientId],
      (err, row) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(404).json({ error: 'Client not found' });
        }

        // Build update query dynamically
        const updates = [];
        const values = [];

        if (value.name !== undefined) {
          updates.push('name = ?');
          values.push(value.name);
        }

        if (value.description !== undefined) {
          updates.push('description = ?');
          values.push(value.description || null);
        }

        if (value.department !== undefined) {
          updates.push('department = ?');
          values.push(value.department || null);
        }

        if (value.email !== undefined) {
          updates.push('email = ?');
          values.push(value.email || null);
        }

        updates.push('updated_at = CURRENT_TIMESTAMP');
        values.push(clientId);

        const query = `UPDATE clients SET ${updates.join(', ')} WHERE id = ?`;

        db.run(query, values, function(err) {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Failed to update client' });
          }

          // Return updated client
          db.get(
            `${CLIENT_SELECT} WHERE id = ?`,
            [clientId],
            (err, row) => {
              if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ error: 'Client updated but failed to retrieve' });
              }

              res.json({
                message: 'Client updated successfully',
                client: row
              });
            }
          );
        });
      }
    );
  } catch (error) {
    next(error);
  }
});

// Archive all active shared clients without deleting historical work entries or projects
router.delete('/', (req, res) => {
  const db = getDatabase();

  db.run(
    'UPDATE clients SET archived_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE archived_at IS NULL',
    [],
    function(err) {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Failed to archive clients' });
      }

      res.json({
        message: 'All active clients archived successfully',
        removedCount: this.changes
      });
    }
  );
});

// Archive or restore a client: shared ID parsing, existence check, UPDATE, re-fetch and error handling
function setClientArchivedState(req, res, { updateQuery, action, pastTense }) {
  const clientId = Number.parseInt(req.params.id);

  if (Number.isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }

  const db = getDatabase();

  db.get(
    'SELECT id FROM clients WHERE id = ?',
    [clientId],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!row) {
        return res.status(404).json({ error: 'Client not found' });
      }

      db.run(updateQuery, [clientId], function(err) {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: `Failed to ${action} client` });
        }

        db.get(
          `${CLIENT_SELECT} WHERE id = ?`,
          [clientId],
          (err, client) => {
            if (err) {
              console.error('Database error:', err);
              return res.status(500).json({ error: `Client ${pastTense} but failed to retrieve` });
            }

            res.json({
              message: `Client ${pastTense} successfully`,
              client
            });
          }
        );
      });
    }
  );
}

// Archive client without deleting historical work entries or projects
router.delete('/:id', (req, res) => {
  setClientArchivedState(req, res, {
    updateQuery: 'UPDATE clients SET archived_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND archived_at IS NULL',
    action: 'archive',
    pastTense: 'archived'
  });
});

// Restore archived client
router.post('/:id/restore', (req, res) => {
  setClientArchivedState(req, res, {
    updateQuery: 'UPDATE clients SET archived_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND archived_at IS NOT NULL',
    action: 'restore',
    pastTense: 'restored'
  });
});

module.exports = router;
