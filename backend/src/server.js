require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const clientRoutes = require('./routes/clients');
const workEntryRoutes = require('./routes/workEntries');
const reportRoutes = require('./routes/reports');
const projectRoutes = require('./routes/projects');
const predictDurationRoutes = require('./routes/predictDuration');
const searchRoutes = require('./routes/search');
const categorizeRoutes = require('./routes/categorize');
const chatRoutes = require('./routes/chat');

const { initializeDatabase } = require('./database/init');
const { errorHandler } = require('./middleware/errorHandler');
const { envPositiveInt } = require('./config/env');

const app = express();
const PORT = process.env.PORT || 3001;

// Security middleware
app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:5173',
  credentials: true
}));

// Rate limiting (limits are overridable for load testing, see load-tests/README.md)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: envPositiveInt('RATE_LIMIT_MAX', 100) // requests per IP per windowMs
});
app.use(limiter);

// Stricter limit on login: the endpoint auto-creates accounts (see SECURITY.md)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: envPositiveInt('LOGIN_RATE_LIMIT_MAX', 20),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts, please try again later' }
});
app.use('/api/auth/login', loginLimiter);

// Logging
app.use(morgan('combined'));

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/work-entries', workEntryRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/predict-duration', predictDurationRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/categorize', categorizeRoutes);
app.use('/api/chat', chatRoutes);

// Error handling
app.use(errorHandler);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Initialize database and start server
async function startServer() {
  try {
    await initializeDatabase();
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/health`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

void startServer();

module.exports = app;
