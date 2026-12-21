# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

This file is curated from the git history. `scripts/generate-changelog.sh` regenerates a
commit-level version from Conventional Commit subjects (see the script header for usage).
Breaking changes are marked **BREAKING**; upgrade steps are in [MIGRATION.md](MIGRATION.md).

## [Unreleased]

### Changed

- **BREAKING** `DELETE /api/clients` now returns `removedCount` instead of `archivedCount`. Update API consumers accordingly (see [MIGRATION.md](MIGRATION.md)).

## [1.0.0] - 2026-12-06

### Added

- Versioned database migration runner: schema changes are applied in order inside a transaction and recorded in a `schema_migrations` table (migrations 1–6), in both the dev backend and the Docker image ([#1](https://github.com/raditha-codev/timesheet-app/pull/1)).
- Projects: create, edit and delete projects linked to a client, with start date and status (`active`, `completed`, `on-hold`), via `/api/projects` and a new Projects page. Work entries are not linked to projects yet ([#5](https://github.com/raditha-codev/timesheet-app/pull/5)).
- Client archive and restore: archive a client (or all active clients) and restore it later with `POST /api/clients/:id/restore`; `GET /api/clients?includeArchived=true` lists archived clients ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- Duplicate a work entry with `POST /api/work-entries/:id/duplicate`; the copy goes on the date in the request body or, if omitted, today's server-local date; API only, no UI yet ([#16](https://github.com/raditha-codev/timesheet-app/pull/16)).
- LLM categorization: `POST /api/work-entries/:id/categorize` assigns a category and one-sentence summary using any OpenAI-compatible API (`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_TIMEOUT_MS`), with a Categorize button in the UI, a 10 requests/minute per-user limit and a fallback when the LLM is unconfigured or fails ([#28](https://github.com/raditha-codev/timesheet-app/pull/28), [#29](https://github.com/raditha-codev/timesheet-app/pull/29)).
- `RATE_LIMIT_MAX` and `LOGIN_RATE_LIMIT_MAX` environment variables to override the per-IP rate limits ([#24](https://github.com/raditha-codev/timesheet-app/pull/24)).
- Test suites: backend Jest coverage gate at 80% ([#7](https://github.com/raditha-codev/timesheet-app/pull/7)), frontend Vitest coverage ([#13](https://github.com/raditha-codev/timesheet-app/pull/13), [#18](https://github.com/raditha-codev/timesheet-app/pull/18)), Playwright end-to-end tests ([#11](https://github.com/raditha-codev/timesheet-app/pull/11)) and visual regression baselines for desktop and mobile ([#25](https://github.com/raditha-codev/timesheet-app/pull/25)), and a k6 load-test suite ([#24](https://github.com/raditha-codev/timesheet-app/pull/24)).
- CI: backend tests with coverage ([#9](https://github.com/raditha-codev/timesheet-app/pull/9)) and Playwright E2E on pull requests ([#12](https://github.com/raditha-codev/timesheet-app/pull/12)); Trivy, CodeQL, gitleaks, Dependabot and backend `npm audit` ([#14](https://github.com/raditha-codev/timesheet-app/pull/14)).

### Changed

- **BREAKING** Clients are shared by all users instead of belonging to the user who created them. The `clients.user_email` column is replaced by `created_by` (audit only) and `archived_at` (migration 5). Work entries and projects are still scoped to their owner ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- **BREAKING** `DELETE /api/clients/:id` and `DELETE /api/clients` archive clients instead of deleting them, and no longer cascade-delete work entries or projects. The bulk response field `deletedCount` is now `archivedCount`. `GET /api/clients` hides archived clients unless `includeArchived=true` is passed ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- **BREAKING** `backend/src/config/production.js` reads `JWT_SECRET`, `DATABASE_URL` and `SENDGRID_API_KEY` from the environment and throws when imported if any is missing. The servers don't import it today, so this only affects code that does ([#9](https://github.com/raditha-codev/timesheet-app/pull/9)).
- **BREAKING** The Deploy workflow reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `SLACK_BOT_TOKEN`, `GITHUB_PAT` and `STRIPE_SECRET_KEY` from GitHub Actions secrets ([#10](https://github.com/raditha-codev/timesheet-app/pull/10)).
- **BREAKING** The Docker image no longer allows cross-origin requests in production unless `FRONTEND_URL` is set; it previously reflected any origin with credentials ([#15](https://github.com/raditha-codev/timesheet-app/pull/15)).
- **BREAKING** Work-entry `date` fields must be plain `YYYY-MM-DD` calendar dates; full ISO timestamps such as `2026-11-25T10:00:00Z` are rejected with `400`. Dates are stored and returned as `YYYY-MM-DD`, and legacy epoch-millisecond dates are normalized on read and by migration 4 ([#3](https://github.com/raditha-codev/timesheet-app/pull/3), [#4](https://github.com/raditha-codev/timesheet-app/pull/4), [#6](https://github.com/raditha-codev/timesheet-app/pull/6)).
- Editing a work entry's description clears its saved category and summary ([#28](https://github.com/raditha-codev/timesheet-app/pull/28)).
- Backend installs skip optional dependencies (`backend/.npmrc`: `omit=optional`); sqlite3 stays on 5.x for glibc < 2.38 compatibility ([#16](https://github.com/raditha-codev/timesheet-app/pull/16)).
- Weekly dependency version bump for frontend and backend ([#2](https://github.com/raditha-codev/timesheet-app/pull/2)).
- Internal refactors: deduplicated report and client archive/restore handlers, `Number.parseInt`/`Number.isNaN` instead of globals ([#20](https://github.com/raditha-codev/timesheet-app/pull/20), [#21](https://github.com/raditha-codev/timesheet-app/pull/21), [#22](https://github.com/raditha-codev/timesheet-app/pull/22), [#23](https://github.com/raditha-codev/timesheet-app/pull/23)).

### Removed

- Hard deletion of clients through the API and UI; use archive and restore instead ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- Temporary files for CSV exports; reports are streamed directly to the response ([#14](https://github.com/raditha-codev/timesheet-app/pull/14)).

### Fixed

- Work-entry dates shifted by one day for users outside UTC, and editing an entry changed dates the user did not touch ([#3](https://github.com/raditha-codev/timesheet-app/pull/3), [#4](https://github.com/raditha-codev/timesheet-app/pull/4)).
- Clients created by one user were invisible to everyone else ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- Archived clients could still receive new work entries or projects through concurrent writes; archived clients' history stays visible in entries, projects and reports ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- Client pickers label duplicate (including visually identical) client names so they can be told apart ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- Migration 5 preserves the client ID sequence so archived IDs are not reused ([#13](https://github.com/raditha-codev/timesheet-app/pull/13)).
- PDF report rows were misaligned after a page break ([#8](https://github.com/raditha-codev/timesheet-app/pull/8)).
- SQLite foreign keys were not enforced ([#5](https://github.com/raditha-codev/timesheet-app/pull/5)).
- Docker image did not mount the projects routes or include the projects and client department/email migrations ([#5](https://github.com/raditha-codev/timesheet-app/pull/5)).
- Invalid project start dates are rejected with a validation message ([#5](https://github.com/raditha-codev/timesheet-app/pull/5)).
- Work-entry form errors now show inside the dialog, and icon buttons have accessible labels ([#11](https://github.com/raditha-codev/timesheet-app/pull/11)).
- Stale projects and work entries stayed cached after a client was removed ([#6](https://github.com/raditha-codev/timesheet-app/pull/6)).
- Mobile pages overflowed the 375 px viewport; wide tables now scroll inside their container ([#25](https://github.com/raditha-codev/timesheet-app/pull/25)).
- `RATE_LIMIT_MAX=1e6` was truncated to 1 ([#24](https://github.com/raditha-codev/timesheet-app/pull/24)).
- Categorization: no save if the entry was edited during the LLM call (returns `409`), existing categories are kept when the LLM falls back, blank entries no longer report an LLM outage, and failed LLM responses free their connection ([#28](https://github.com/raditha-codev/timesheet-app/pull/28), [#29](https://github.com/raditha-codev/timesheet-app/pull/29)).

### Security

- Removed hard-coded production secrets (JWT signing key, database URL, SendGrid key) from `backend/src/config/production.js` and cloud/Slack/GitHub/Stripe credentials from the Deploy workflow ([#9](https://github.com/raditha-codev/timesheet-app/pull/9), [#10](https://github.com/raditha-codev/timesheet-app/pull/10)). These values were committed to history and should be rotated.
- The query cache is cleared on logout so one account's data is not shown to the next user on the same browser ([#5](https://github.com/raditha-codev/timesheet-app/pull/5)).
- CSV exports neutralize spreadsheet formula injection, and concurrent exports can no longer read each other's temporary files ([#13](https://github.com/raditha-codev/timesheet-app/pull/13), [#14](https://github.com/raditha-codev/timesheet-app/pull/14)).
- Duplicating another user's work entry returns `404`, not `403`, so entry IDs cannot be enumerated ([#16](https://github.com/raditha-codev/timesheet-app/pull/16)).
- `POST /api/auth/login` is limited to 20 requests per 15 minutes per IP, on top of the global 100 ([#14](https://github.com/raditha-codev/timesheet-app/pull/14)).
- Replaced the backtracking email regex with a linear-time check (ReDoS, CodeQL) and stopped the Docker image reflecting arbitrary CORS origins ([#15](https://github.com/raditha-codev/timesheet-app/pull/15)).
- LLM API keys, model output and JSON parser messages quoting model output are not logged ([#28](https://github.com/raditha-codev/timesheet-app/pull/28)).
- Dependency CVE fixes: `tar` 8.0.5, `cross-spawn` 7.1.2, `minimatch` 11.0.10, `@tootallnate/once` 2.0.1, and a patched runtime Docker image ([#14](https://github.com/raditha-codev/timesheet-app/pull/14), [#15](https://github.com/raditha-codev/timesheet-app/pull/15), [#16](https://github.com/raditha-codev/timesheet-app/pull/16), [#26](https://github.com/raditha-codev/timesheet-app/pull/26)).
- Documented that `x-user-email` header authentication is self-asserted and not an access-control boundary ([SECURITY.md](SECURITY.md), [#14](https://github.com/raditha-codev/timesheet-app/pull/14)).

## [0.1.0] - 2026-09-03

### Added

- Initial import of the workshop application: email-only login, client and work-entry management, per-client hour reports with CSV and PDF export, Express + SQLite (in-memory) backend, React + TypeScript + Material UI frontend, Docker image, Jest tests and PR quality-check workflows.

[Unreleased]: https://github.com/raditha-codev/timesheet-app/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/raditha-codev/timesheet-app/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/raditha-codev/timesheet-app/releases/tag/v0.1.0
