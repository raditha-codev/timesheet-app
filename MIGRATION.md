# Migrating to 1.0.0

1.0.0 contains breaking changes for API consumers, deployments and stored data. This guide covers upgrading from 0.1.0 (the initial workshop import, commit `82cdf7c`). See [CHANGELOG.md](CHANGELOG.md) for the full list of changes.

## Summary

| Area | What breaks | Action |
|---|---|---|
| Clients API | Clients are shared; delete now archives; `deletedCount` → `archivedCount`; archived clients hidden by default | Update API clients (step 1) |
| Work-entry API | `date` must be `YYYY-MM-DD`; timestamps return `400` | Send calendar dates (step 2) |
| Database | Migrations 2–6 rebuild `clients` and add columns on startup | Back up file-backed databases first (step 3) |
| Production config | `config/production.js` throws on import without `JWT_SECRET`, `DATABASE_URL`, `SENDGRID_API_KEY` (no server entry point imports it today) | Set environment variables if you use it (step 4) |
| Deploy workflow | Credentials come from GitHub Actions secrets | Add secrets and rotate leaked values (step 5) |
| Docker CORS | Cross-origin requests blocked in production by default | Set `FRONTEND_URL` if the UI is on another origin (step 6) |

## 1. Clients API

Clients are now shared by every user. Work entries and projects are still private to the user who created them.

| Request | 0.1.0 | 1.0.0 |
|---|---|---|
| `GET /api/clients` | Only the caller's clients | All active clients; add `?includeArchived=true` to include archived ones |
| `GET /api/clients/:id` | `404` for other users' clients | Any client, including archived (`archived_at` set) |
| `PUT /api/clients/:id` | Owner only | Any user |
| `DELETE /api/clients/:id` | Deletes the client and cascades to its work entries and projects | Sets `archived_at`; work entries, projects and reports are kept |
| `DELETE /api/clients` | Deletes the caller's clients; returns `deletedCount` | Archives **all active clients for every user**; returns `removedCount` |
| `POST /api/clients/:id/restore` | n/a | Clears `archived_at` |

Client objects gain an `archived_at` field (`null` when active) and no longer expose `user_email`.

Creating a work entry or project for an archived client, or moving one to an archived client, returns `400` with `{ "error": "Client is archived" }`. Restore the client first.

To update a consumer:

- Read `removedCount` instead of `archivedCount`/`deletedCount` from bulk delete responses.
- If you relied on delete removing work entries, delete those entries explicitly with `DELETE /api/work-entries/:id`.
- Don't call `DELETE /api/clients` as a per-user cleanup; it now affects everyone.
- Pass `includeArchived=true` wherever archived clients must still be listed (for example, historical reports).

## 2. Work-entry dates

`date` in `POST /api/work-entries`, `PUT /api/work-entries/:id` and the new `POST /api/work-entries/:id/duplicate` must be a calendar date string:

```json
{ "clientId": 1, "hours": 2, "date": "2026-11-25" }
```

Values such as `"2026-11-25T10:00:00Z"` or epoch numbers now return `400` with `date must be a valid calendar date (YYYY-MM-DD)`. Send the user's local date, not a UTC conversion, so entries do not move to the previous or next day.

Responses always return `date` as `YYYY-MM-DD`.

## 3. Database

The backend now applies versioned migrations on startup and records them in `schema_migrations`:

| Version | Name | Effect |
|---|---|---|
| 1 | `initial_schema` | Existing tables (`CREATE TABLE IF NOT EXISTS`, no-op on old databases) |
| 2 | `create_projects` | Adds `projects` |
| 3 | `add_client_department_email` | Adds `clients.department` and `clients.email` (Docker database only; no-op in the dev backend) |
| 4 | `normalize_work_entry_dates` | Converts epoch-millisecond `work_entries.date` values to `YYYY-MM-DD` |
| 5 | `share_clients_across_users` | Rebuilds `clients`: `user_email` → `created_by`, adds `archived_at`, keeps IDs and the ID sequence |
| 6 | `add_work_entry_category_summary` | Adds `work_entries.category` and `work_entries.summary` |

**In-memory database (default dev backend):** nothing to do; the schema is created fresh on every start.

**File-backed database (Docker, `DATABASE_PATH`, default `/app/data/timesheet.db`):** a 0.1.0 database has no `schema_migrations` table, so all six migrations run on the first 1.0.0 start. Each migration runs in a transaction and stops the server on failure.

1. Stop the 0.1.0 container.
2. Back up the database file, for example:
   ```bash
   docker cp <container>:/app/data/timesheet.db ./timesheet-0.1.0-backup.db
   ```
3. Start 1.0.0 with the same volume and check the log for `Applied migration 1` … `Applied migration 6`.
4. Verify on a copy (the runtime image has no `sqlite3` CLI). Replace `/app/data/timesheet.db` here and in step 2 with your `DATABASE_PATH` if you set one:
   ```bash
   docker cp <container>:/app/data/timesheet.db ./timesheet-1.0.0.db
   sqlite3 timesheet-1.0.0.db "SELECT version, name FROM schema_migrations ORDER BY version;"
   ```

After migration 5, every user sees every existing client. If several users created clients with the same name, they now appear as separate entries (the pickers label duplicates). Merge them by moving work entries and projects to one client and archiving the others.

There are no down migrations. To roll back, stop 1.0.0, restore the backup file and start 0.1.0.

## 4. Production configuration

`backend/src/config/production.js` no longer contains secrets. Neither `backend/src/server.js` nor the Docker server imports it today, so the app starts without these variables. Any code that does `require('./config/production')` now throws `Missing required environment variables: ...` unless all of these are set:

| Variable | Purpose |
|---|---|
| `JWT_SECRET` | JWT signing key (use a long random value) |
| `DATABASE_URL` | Production database connection string |
| `SENDGRID_API_KEY` | Outgoing email |
| `JWT_EXPIRES_IN` | Optional, defaults to `24h` |

Provide them from your hosting platform's secret store, not from a committed file. See `backend/.env.example`.

## 5. Deploy workflow secrets

`.github/workflows/deploy.yml` reads its credentials from repository secrets. Add these under **Settings → Secrets and variables → Actions**:

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `SLACK_BOT_TOKEN`
- `GITHUB_PAT`
- `STRIPE_SECRET_KEY`

The values previously hard-coded in `deploy.yml` and `backend/src/config/production.js` remain in git history. Treat them as compromised and rotate them with each provider.

## 6. Docker CORS and rate limits

The Docker image serves the frontend from the same origin. In production it now rejects cross-origin requests unless `FRONTEND_URL` is set. If your UI is hosted elsewhere, set it:

```bash
docker run -e FRONTEND_URL=https://timesheet.example.com ...
```

`POST /api/auth/login` is now limited to 20 requests per 15 minutes per IP, in addition to the global 100. Clients behind a shared NAT or proxy may hit `429` sooner. Raise the limits with `LOGIN_RATE_LIMIT_MAX` and `RATE_LIMIT_MAX` only when needed (for example, load tests).

## 7. Optional: new features

These need no action to upgrade but can be turned on:

- **LLM categorization:** set `LLM_API_KEY` (and optionally `LLM_BASE_URL`, `LLM_MODEL`, `LLM_TIMEOUT_MS`). Without a key, `POST /api/work-entries/:id/categorize` uses a fallback (`category: "other"`). See the README's LLM Categorization section.
- **Dependency installs:** `backend/.npmrc` sets `omit=optional`. Run `npm ci` in `backend/` after pulling so the lockfile changes apply.
