const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { categorizeRequestSchema } = require('../validation/schemas');
const { suggestCategory } = require('../services/categorizer');

const router = express.Router();

router.use(authenticateUser);

router.post('/', async (req, res, next) => {
  const { error, value } = categorizeRequestSchema.validate(req.body);
  if (error) {
    return next(error);
  }

  const db = getDatabase();

  try {
    let description = value.description;

    if (value.entry_id !== undefined) {
      const entry = await new Promise((resolve, reject) => {
        db.get(
          'SELECT id, description FROM work_entries WHERE id = ? AND user_email = ?',
          [value.entry_id, req.userEmail],
          (err, row) => (err ? reject(err) : resolve(row))
        );
      });

      if (!entry) {
        return res.status(404).json({ error: 'Work entry not found' });
      }

      if (description === undefined) {
        description = entry.description || '';
      }
    }

    const suggestion = await suggestCategory(db, req.userEmail, description || '');
    return res.json({
      ...suggestion,
      ...(value.entry_id !== undefined ? { entry_id: value.entry_id } : {})
    });
  } catch (err) {
    console.error('Categorization error:', err);
    return res.status(500).json({ error: 'Failed to categorize work entry' });
  }
});

module.exports = router;
