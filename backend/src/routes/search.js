const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { searchWorkEntries } = require('../services/searchService');

const router = express.Router();

router.use(authenticateUser);

router.get('/', async (req, res) => {
  const { q, limit } = req.query;

  if (typeof q !== 'string') {
    return res.status(400).json({ error: 'Search query parameter q is required' });
  }

  try {
    const db = getDatabase();
    const results = await searchWorkEntries(db, req.userEmail, q, limit);
    return res.json({ query: q, results });
  } catch (err) {
    console.error('FTS search error:', err);
    return res.status(500).json({ error: 'Failed to search work entries' });
  }
});

module.exports = router;
