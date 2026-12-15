# Employee Time Tracking Application

A full-stack web application for tracking and reporting employee hourly work across different clients.

## ⚠️ Important Notes

### Data Persistence
**This application uses SQLite in-memory database as specified in requirements.**
- ⚠️ **All data is lost when the backend server restarts**
- Suitable for development and testing
- For production use, modify `backend/src/database/init.js` to use file-based SQLite instead of `:memory:`

### Authentication
- Email-only authentication with JWT tokens
- No password required - assumes trusted internal network
- Anyone with a valid email can create an account and log in
- Consider integrating with company SSO for production use

## Features

- ✅ User authentication (email-based with JWT tokens)
- ✅ Add, edit, archive, and restore shared clients without losing historical work entries
- ✅ Add, edit, and delete hourly work entries for each client
- ✅ View hourly reports for each client
- ✅ Export hourly reports to CSV or PDF

## Tech Stack

### Frontend
- **React** with TypeScript
- **Vite** for build tooling
- **Material UI** for components
- **React Query** for server state management
- **React Router** for navigation
- **Axios** for API calls

### Backend
- **Node.js** with Express
- **SQLite** in-memory database
- **JWT** for authentication
- **Joi** for validation
- **PDFKit** for PDF generation
- **csv-writer** for CSV export

## Project Structure

```
.
├── backend/
│   ├── src/
│   │   ├── database/
│   │   │   └── init.js           # Database initialization
│   │   ├── middleware/
│   │   │   ├── auth.js           # JWT authentication
│   │   │   └── errorHandler.js  # Error handling
│   │   ├── routes/
│   │   │   ├── auth.js           # Authentication endpoints
│   │   │   ├── clients.js        # Client CRUD
│   │   │   ├── workEntries.js    # Work entry CRUD
│   │   │   └── reports.js        # Reporting & export
│   │   ├── validation/
│   │   │   └── schemas.js        # Joi validation schemas
│   │   └── server.js             # Express server
│   ├── package.json
│   └── DEPLOYMENT.md             # Production deployment guide
│
└── frontend/
    ├── src/
    │   ├── api/
    │   │   └── client.ts         # API client with JWT
    │   ├── components/
    │   │   └── Layout.tsx        # Main layout
    │   ├── contexts/
    │   │   └── AuthContext.tsx   # Auth state management
    │   ├── pages/
    │   │   ├── LoginPage.tsx     # Login page
    │   │   ├── DashboardPage.tsx # Dashboard
    │   │   ├── ClientsPage.tsx   # Client management
    │   │   ├── WorkEntriesPage.tsx # Work entry management
    │   │   └── ReportsPage.tsx   # Reports & exports
    │   ├── types/
    │   │   └── api.ts            # TypeScript interfaces
    │   └── App.tsx               # Main app component
    └── package.json
```

## Getting Started

### Prerequisites
- Node.js 18+ installed
- npm or yarn package manager

### Backend Setup

1. Navigate to backend directory:
```bash
cd backend
```

2. Install dependencies:
```bash
npm install
```

3. Create environment file:
```bash
cp .env.example .env
```

4. Update `.env` with your configuration:
```bash
PORT=3001
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
JWT_SECRET=your-secure-secret-key-change-this
JWT_EXPIRES_IN=24h
LLM_API_KEY=
LLM_MODEL=gpt-4o-mini
LLM_BASE_URL=https://api.openai.com/v1
DATABASE_URL=
SENDGRID_API_KEY=
```

`LLM_API_KEY`, `LLM_MODEL`, and `LLM_BASE_URL` configure the OpenAI-compatible LLM used by the Assistant chat endpoint (`POST /api/chat`) and legacy LLM categorization. Leave `LLM_API_KEY` empty to run with graceful local fallbacks.

In production, `JWT_SECRET`, `DATABASE_URL` and `SENDGRID_API_KEY` must be provided from the hosting platform's secret store; `config/production.js` throws at startup if any of them is missing.

5. Start the development server:
```bash
npm run dev
```

Backend will be running at `http://localhost:3001`

### Frontend Setup

1. Navigate to frontend directory:
```bash
cd frontend
```

2. Install dependencies:
```bash
npm install
```

3. Create environment file:
```bash
cp .env.example .env
```

4. Update `.env`:
```bash
VITE_API_URL=http://localhost:3001
```

5. Start the development server:
```bash
npm run dev
```

Frontend will be running at `http://localhost:5173`

## Usage

1. Open `http://localhost:5173` in your browser
2. Enter any email address to log in (no password required)
3. Start adding clients and tracking work hours
4. View reports and export data as CSV or PDF

## API Endpoints

### Authentication
- `POST /api/auth/login` - Login with email, returns JWT token
- `GET /api/auth/me` - Get current user info (requires auth)

### Clients
- `GET /api/clients` - Get active shared clients (`?includeArchived=true` includes archived clients)
- `POST /api/clients` - Create new client
- `GET /api/clients/:id` - Get specific client, including archived clients
- `PUT /api/clients/:id` - Update client
- `DELETE /api/clients` - Archive all active clients without deleting historical data
- `DELETE /api/clients/:id` - Archive client without deleting historical data
- `POST /api/clients/:id/restore` - Restore archived client

### Work Entries
- `GET /api/work-entries` - Get all work entries (optional ?clientId filter)
- `POST /api/work-entries` - Create new work entry
- `GET /api/work-entries/:id` - Get specific work entry
- `PUT /api/work-entries/:id` - Update work entry
- `DELETE /api/work-entries/:id` - Delete work entry
- `POST /api/work-entries/:id/categorize` - Categorize and summarize a work entry with an LLM (see [LLM Categorization](#llm-categorization))

The work-entry `date` is a calendar date in `YYYY-MM-DD` format, not a timestamp. The API rejects impossible dates and returns dates in the same format.

### Reports
- `GET /api/reports/client/:clientId` - Get hourly report for client
- `GET /api/reports/export/csv/:clientId` - Export report as CSV
- `GET /api/reports/export/pdf/:clientId` - Export report as PDF

All authenticated endpoints require `Authorization: Bearer <token>` header.

## LLM Categorization

`POST /api/work-entries/:id/categorize` asks an LLM to assign one category to a work entry and write a one-sentence summary, saves both on the entry (`category` and `summary` columns, returned by the work-entry `GET` endpoints) and returns:

```json
{ "workEntry": { "id": 1, "category": "development", "summary": "Fixed the login redirect bug.", "...": "..." },
  "category": "development", "summary": "Fixed the login redirect bug.", "source": "llm", "keptExisting": false }
```

In the UI, use the sparkle (Categorize) button in a row's Actions column; the category shows as a chip and the summary under the description.

**Categories:** `development`, `meeting`, `review`, `admin`, `planning`, `support`, `research`, `other`. Any other value the model returns is stored as `other`.

**Configuration** (backend environment variables):

| Variable | Default | Description |
| --- | --- | --- |
| `LLM_API_KEY` | _(unset)_ | API key sent as `Authorization: Bearer`. When unset, no LLM call is made and every request uses the fallback. |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Base URL of any OpenAI-compatible API; the backend calls `{LLM_BASE_URL}/chat/completions`. |
| `LLM_MODEL` | `gpt-4o-mini` | Model name passed in the request. |
| `LLM_TIMEOUT_MS` | `10000` | Request timeout in milliseconds. |

It works with any endpoint that implements the OpenAI chat-completions schema (with `response_format: { "type": "json_object" }`), for example OpenAI, Azure OpenAI, Ollama (`LLM_BASE_URL=http://localhost:11434/v1`) or a LiteLLM proxy.

**Rate limit:** 10 requests per minute per user (keyed by `x-user-email`), on top of the global per-IP limit. Extra requests get `429` with `{ "error": "Too many categorization requests: ..." }`.

**Fallback:** if `LLM_API_KEY` is unset, the entry has no description, or the LLM call fails (network error, timeout, non-2xx response, malformed JSON), the endpoint still returns `200` with `source: "fallback"`:

- If the entry has no category yet, it saves and returns `{ "category": "other", "summary": <description>, "source": "fallback", "keptExisting": false }`.
- If the entry is already categorized (checked when saving, so a category saved by a concurrent request also counts), nothing is overwritten: the response returns the stored `category` and `summary` with `"keptExisting": true`, and the UI shows an info message that the LLM was unavailable and the existing category was kept (not for entries without a description, which are never sent to the LLM).

An LLM result (`source: "llm"`, `keptExisting: false`) always replaces the stored category and summary. In every case the save only happens if the description is unchanged since categorization started; otherwise the endpoint returns `409`. The API key and model responses are never logged.

## Security Features

- JWT-based authentication with 24-hour token expiration
- Rate limiting on authentication endpoints (5 attempts per 15 minutes)
- CORS protection
- Helmet security headers
- Input validation with Joi schemas
- SQL injection protection with parameterized queries

## Development

### Git Hooks (secrets detection)

A [Husky](https://typicode.github.io/husky/) pre-commit hook scans staged files with [gitleaks](https://github.com/gitleaks/gitleaks) and blocks the commit if it finds a secret. CI runs the same scan in `.github/workflows/secret-scan.yml`.

```bash
npm install        # from the repo root; installs Husky and sets core.hooksPath to .husky/_
gitleaks version   # needs gitleaks v8.20.0+ on your PATH (brew install gitleaks, or a release binary)
```

If gitleaks isn't installed, the hook stops the commit and prints install instructions. For a false positive, add the fingerprint the hook prints to `.gitleaksignore`; `git commit --no-verify` skips the hook.

### Backend Development
```bash
cd backend
npm run dev  # Starts with nodemon for auto-reload
```

### Frontend Development
```bash
cd frontend
npm run dev  # Starts Vite dev server with HMR
```

### Running Tests

**Backend:**
```bash
cd backend
npm test                    # Run all tests
npm run test:coverage       # Run tests with coverage report
npm run test:watch          # Run tests in watch mode
```

**Load tests (k6):** see [load-tests/README.md](load-tests/README.md) and the [baseline results](load-tests/BASELINE.md).

### Test Coverage

The backend has comprehensive test coverage with **161 tests** across 8 test suites:

| File | Statements | Branches | Functions | Lines |
|------|------------|----------|-----------|-------|
| **Overall** | **90.16%** | **93.82%** | **92.18%** | **90.35%** |
| database/init.js | 100% | 100% | 100% | 100% |
| middleware/auth.js | 100% | 100% | 100% | 100% |
| middleware/errorHandler.js | 100% | 100% | 100% | 100% |
| routes/auth.js | 100% | 100% | 100% | 100% |
| routes/clients.js | 97.89% | 100% | 100% | 97.89% |
| routes/workEntries.js | 98.41% | 100% | 100% | 98.41% |
| routes/reports.js | 64.15% | 69.44% | 68.75% | 64.42% |
| validation/schemas.js | 100% | 100% | 100% | 100% |

Coverage thresholds are configured in `jest.config.js`:
- Statements: 60%
- Branches: 60%
- Functions: 65%
- Lines: 60%

### Building for Production

**Backend:**
```bash
cd backend
npm start  # Production mode
```

**Frontend:**
```bash
cd frontend
npm run build  # Creates optimized production build in dist/
npm run preview  # Preview production build
```

## Production Deployment

See `backend/DEPLOYMENT.md` for detailed production deployment instructions.

### Deployment secrets
The Deploy workflow (`.github/workflows/deploy.yml`) reads its credentials from GitHub Actions repository secrets. Set these under **Settings → Secrets and variables → Actions**:

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `SLACK_BOT_TOKEN`
- `GITHUB_PAT`
- `STRIPE_SECRET_KEY`

### Quick Production Checklist
- [ ] Set strong `JWT_SECRET` in environment variables
- [ ] Configure proper `FRONTEND_URL` for CORS
- [ ] Consider switching to file-based SQLite for data persistence
- [ ] Set up HTTPS/SSL certificates
- [ ] Configure proper logging and monitoring
- [ ] Set up automated backups (if using persistent storage)
- [ ] Review and adjust rate limiting settings
- [ ] Consider integrating with company SSO

## Known Limitations

1. **In-memory database** - All data is lost on server restart
2. **Email-only auth** - No password protection, assumes trusted network
3. **No user roles** - All users have equal access to all data
4. **Single-server architecture** - Not designed for horizontal scaling
5. **No real-time updates** - Changes require page refresh

## Future Enhancements

- Persistent database storage
- User roles and permissions
- Multi-tenancy support
- Real-time updates with WebSockets
- Advanced reporting and analytics
- Email notifications
- Mobile app
- Integration with calendar systems

## License

MIT

## Support

For issues or questions, please contact your system administrator.
