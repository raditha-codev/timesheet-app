const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { chatRequestSchema } = require('../validation/schemas');
const { runAgent } = require('../agent/agent');

const router = express.Router();

router.use(authenticateUser);

router.post('/', async (req, res, next) => {
  const { error, value } = chatRequestSchema.validate(req.body);
  if (error) {
    return next(error);
  }

  try {
    const db = getDatabase();
    const response = await runAgent(db, req.userEmail, value.message, {
      today: value.client_date
    });
    return res.json(response);
  } catch (err) {
    console.error('Chat route error:', err);
    return res.status(500).json({ error: 'Failed to process chat message' });
  }
});

module.exports = router;
