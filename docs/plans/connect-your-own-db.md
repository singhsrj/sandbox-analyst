# Plan: connect your own database

Handoff for the next session. Status as of 2026-12-01: **Phases 1-3 merged (PR #10, #11, #12).
Next: signed-in check locally (Neon branch + Docker Postgres), then enabling in prod, then Phase 4.** The full design rationale is ADR-030 in `docs/decisions.md`; this file is the
short version plus the Phase 3 plan.

---

## 1. Decisions made by the owner (do not re-ask)

1. **Writable roles are refused.** No "warn and confirm". The owner gets a `GRANT SELECT` script.
2. **Encryption key from env** (`CONNECTION_ENCRYPTION_KEY`, AES-256-GCM). KMS later.
3. **Engines, in order:** Postgres (done) -> MySQL/MariaDB -> SQL Server. Snowflake/BigQuery out
   of scope.
4. **Deleting a connection = recycle bin**, restorable for 7 days, then purged together with its
   threads, runs, sandboxes, checkpoints and files.

## 2. Phases

| # | Phase | Status |
|---|---|---|
| 1 | `DataSource` abstraction; the sample becomes `SampleSource`; no behaviour change | merged, PR #10 |
| 2 | Backend for a user's Postgres: SSRF guard, privilege check, encryption, routes, recycle bin | merged, PR #11 |
| 3 | Web UI (plan below) | merged, PR #12 |
| 4 | Schema tools for big schemas (`search_tables`), mixed-case/quoted table names, profile of a user's DB computed in the sandbox | later |
| 5 | Elastic IP + deployer IAM policy (users must allowlist a fixed address), SECURITY.md, docs/story.md | later |
| 6 | MySQL/MariaDB (`asyncmy`, `START TRANSACTION READ ONLY`, dialect validator + function denylist) | later |
| 7 | SQL Server (no read-only txn: privileges only), SSH tunnels | later |

## 3. What exists now (backend, all in `api/app/`)

- `datasources/base.py`: `DataSource` protocol (`scope`, `large_tables`, `description`,
  `engine_name`, `notes`, `catalog()`, `run_readonly()`), `Catalog`/`Table`/`Column` (with
  `to_dict`/`from_dict`), `SourceUnavailable`.
- `datasources/sample.py` (sample data, unchanged behaviour), `datasources/postgres.py`
  (`connect`, `inspect`, `load_catalog`, `PostgresSource`, `read_only_role_script`).
- `security/net_guard.py` (resolve + require public addresses + pin via `hostaddr`),
  `security/secret_box.py` (AES-GCM, associated data = connection id + owner).
- `db/connection_store.py` (`app.connections`), `db/app_store.py` (threads carry `connection_id`;
  threads of trashed connections are hidden everywhere), migration `db/migrations/0005_connections.sql`.
- `service/connections.py` (test / create / refresh / open_source / trash / restore / purge),
  `service/chat.py` (`prepare(connection_id=...)`, thread bound for life, Langfuse off for user
  data unless `TRACE_USER_CONNECTIONS`).
- `main.py`: hourly purge loop (only when the key is set).

### API the UI will call (`api/app/api/connections.py`)

| Method & path | Auth | Body / result |
|---|---|---|
| `GET /api/connections` | signed in | `{enabled, trash_days, max_connections, connections: [Public]}`; trashed ones included with `deleted_at`, `purge_at` |
| `POST /api/connections/test` | live | `ConnectionIn` -> `TestReport` (always 200 unless rate-limited/disabled) |
| `POST /api/connections` | live | `ConnectionIn + consent: true` -> 201 `{connection}`; **422 `{detail, report}`** when refused |
| `GET /api/connections/{id}` | signed in | `{connection, catalog}` (catalog = tables, columns, keys, `skipped`) |
| `PATCH /api/connections/{id}` | signed in | `{name?, notes?}` |
| `POST /api/connections/{id}/refresh` | live | `{password?}` -> `TestReport` (a failing check is saved: connection becomes unusable) |
| `DELETE /api/connections/{id}` | signed in | -> `{connection}` with `purge_at`; stops sandboxes of its threads |
| `POST /api/connections/{id}/restore` | signed in | 204; 404 after the window |
| `POST /api/chat` | live | new field `connection_id` (only meaningful for a NEW thread); 404 unknown/other's, 409 unusable or mismatched source, 503 feature off |

- `ConnectionIn`: `engine` ("postgres"), `name` (1-60), `host`, `port` (1024-65535, default 5432),
  `database`, `username`, `password`, `schema` (default "public"), `tls_mode`
  ("verify-full" | "require"), `notes` (<= 2000). Unknown fields are rejected.
- `TestReport`: `{ok, stage: "host"|"connect"|"checks", message, checks: [{id, ok, detail}],
  server_version, table_count, skipped_tables, fix_script}`.
  Check ids: `tls`, `not_superuser`, `no_create_role`, `no_write_roles`, `schema`,
  `no_schema_create`, `no_table_writes`, `readable_tables`.
- `Public` connection: `connection_id, engine, name, host, port, database, username, schema,
  tls_mode, notes, usable, checks, checked_at, table_count, skipped_tables, created_at,
  deleted_at, purge_at`. Never the password.
- Threads (`GET /api/threads`) now include `connection_id` (null = sample). The run summary
  (`data-run`) has `data_source` ("sample" or a connection id); `web/src/lib/types.ts` already
  has it as optional.

## 4. Assumptions and known gaps (carry into Phase 3+)

- **Not yet in production:** migration `0005` is NOT applied to Neon (shared with prod), and
  `CONNECTION_ENCRYPTION_KEY` is not set on the server. Until the key is set every route returns
  503 / `enabled: false`. Ask the owner before applying the migration.
- One schema per connection (`ValidationScope` has one schema). Multi-schema is not planned.
- Only lowercase unquoted table names (`^[a-z_][a-z0-9_]{0,62}$`) are queryable; others are listed
  in `skipped`. Max 300 tables. Foreign tables are never offered.
- Views count as "large" (unknown size) for the approval gate.
- `/api/schema` and `/api/profiles/{dataset}` are **sample-only**. A user DB has no profile yet
  (Phase 4); its table list comes from `GET /api/connections/{id}` -> `catalog`.
- The UI has no fixed server address to show for allowlisting yet (Elastic IP is Phase 5).
- `verify-full` uses certifi's CA bundle, so servers with private CAs (e.g. RDS's own CA) need
  `require`. Uploading a CA certificate is not supported.
- The password lives encrypted at rest during the 7-day recycle bin, then is purged with the row.

## 5. Phase 3 plan: web UI

Follow `web/AGENTS.md` and `web/frontend-skills.md` (Next.js 16 differs from older versions:
read `node_modules/next/dist/docs/` before writing Next code). shadcn/ui primitives only,
`lucide-react` icons, tokens from `globals.css`, no `dangerouslySetInnerHTML`.

### 5.1 API client (`web/src/lib/api.ts`, `types.ts`)
- Types: `ConnectionInput`, `ConnectionPublic`, `TestReport`, `Check`, `ConnectionCatalog`;
  `ThreadSummary.connection_id: string | null`.
- Functions: `listConnections`, `testConnection`, `createConnection`, `getConnection`,
  `updateConnection`, `refreshConnection`, `trashConnection`, `restoreConnection`.
- `request()` only keeps a string `detail`. `createConnection` must also read `report` from a
  422 (add a `ConnectionRejectedError` carrying the report).

### 5.2 Data sources screen
- Entry: a "Data sources" button in `components/app/sidebar.tsx` (next to "Data profile").
  Decide in-session between a route (`/app/sources`) and a dialog/panel in the workspace; prefer
  whatever matches how the profile panel opens (keep one pattern).
- List: name, `host/database/schema`, usable badge, table count, last checked; actions: open,
  re-check, delete. A **Recycle bin** section lists trashed ones with "Restore" and
  "Deleted for good on <purge_at>".
- Feature off (`enabled: false`): explain it is not enabled on this server; no form.
- Not live (signed in, no access code): show the list, but testing/saving opens the existing
  access-code dialog (`access-dialog.tsx`), same as asking a question.

### 5.3 Add / edit form
- Fields as in `ConnectionIn`; password field never pre-filled; TLS as a select with a one-line
  explanation of each mode.
- "Test connection" -> render `TestReport.checks` as a checklist (ok / failed with `detail`).
  On failure show `message`; when `fix_script` is present show it in a copyable code block with
  "Run this as an admin, then connect with that user".
- Show a short "read-only user required" note BEFORE the first test (sets expectations).
- Consent checkbox, required to enable Save. Text: previews of query results are sent to the AI
  model; full results are processed in an isolated sandbox; files are kept until the
  conversation is deleted; nothing is sent to our trace tool by default.
- Save -> on 422 show the report the same way as Test.
- Edit: name and notes via PATCH; "Change password" goes through refresh with `password`.
- Notes field: "Business rules the analyst should follow (e.g. revenue = paid invoices)".

### 5.4 Choosing the source for a conversation
- On a new conversation, a picker (shadcn `select`) above/inside the composer: "Sample data"
  plus each usable connection. Disabled once the thread has its first message (bound for life).
- `chat-session.tsx` `prepareSendMessagesRequest`: send `connection_id` with the first message
  of a new thread (sending it on later ones is harmless if equal, a 409 if different).
- Header badge showing the thread's source (from `ThreadSummary.connection_id`); history items
  get a small icon/badge for non-sample threads.
- Example questions on the empty state are sample-specific: hide them (or show generic ones)
  when a user DB is selected.
- Data profile button: for a user DB show its table list from `catalog` (or a "profile coming
  soon" note) instead of the sample profile. Don't show the sample profile for a user DB.

### 5.5 Errors to handle
409 "no longer read-only" / "failed its last check" (link to the source to re-check), 409
data-source mismatch, 404 source gone (trashed), 503 feature off, 429 rate limit (show
`Retry-After`), `DATABASE UNAVAILABLE` text from tools just appears in the answer (no UI work).

### 5.6 Tests
- Vitest + Testing Library like `components/app/__tests__/workspace.test.tsx`, using
  `test-utils/fake-api.ts` (extend it with the connection routes): form validation, checklist
  rendering, fix script shown on refusal, consent gates Save, picker sends `connection_id`,
  picker locked after first message, recycle bin restore.
- `src/lib/__tests__/contract.test.ts` style check that the TS types match the API shapes.
- e2e: extend `web/e2e/mock-api.mjs` with the connection routes and add an `e2e/sources.mjs`.
- Checks before committing: `npm run lint`, `npm run typecheck`, `npm test` in `web/`.

### 5.7 Possible small backend additions (only if the UI needs them)
- `CONNECTION_EGRESS_IP` setting returned by `GET /api/connections`, to tell users what to
  allowlist (real value arrives with the Elastic IP, Phase 5).
- None of the routes above should otherwise need changes.

### 5.8 What was built (2026-12-01)
- Data sources is a side panel in the SAME resizable slot as the data profile (one pattern; the
  slot keeps the panel id `profile`, so saved widths apply to both). Files:
  `data-sources-panel.tsx` (list, recycle bin, view switch), `connection-form.tsx`,
  `connection-details.tsx` (edit, re-check, change password, delete, tables),
  `connection-report.tsx` (checklist, skipped tables, copyable fix script), `source-catalog.tsx`,
  `source-profile-panel.tsx` (the "Data profile" slot for a user DB: table list, "coming soon").
- Source picker ("Asking about [Sample data | ...]") sits ABOVE the composer, outside its form:
  inside it, the form reset after each question also reset Radix Select's hidden native select.
  After the first message it becomes a label. Only usable, non-trashed sources are offered.
- `connection_id` is sent with every message of a thread bound to a source (harmless when equal).
- Chat errors matching a source problem show "Open data sources" (opens that source's details).
- Not done: `contract.test.ts`-style check against real API output (needs a backend-generated
  fixture), `CONNECTION_EGRESS_IP` (5.7), signed-in real-browser e2e (headless cannot sign in to
  Clerk; `e2e/sources.mjs` covers the signed-out panel, jsdom tests cover the rest).
- Pre-existing, unrelated: `e2e/smoke.mjs` predates Clerk (expects the access dialog when signed
  out, and opens `/` instead of `/app`), so it fails on main too.

## 6. Working notes for this machine

- Windows + Git Bash. Bash heredocs can mangle backslashes: write multi-line scripts with the
  Write tool and run them, or use the Edit tool. Docker paths need `MSYS_NO_PATHCONV=1`.
- `uv run pytest` fails with "trampoline"; use `uv run python -m pytest -p no:cacheprovider`.
  `api/tests/api/test_live_api.py` spends Bedrock tokens: leave it out unless asked.
- Live Postgres tests: start the TLS test container (command in the docstring of
  `api/tests/datasources/test_postgres_live.py`), then
  `TEST_PG_ADMIN_URL=postgresql://postgres:admin-test-pw@127.0.0.1:55432/postgres`.
- Local dev: API on port 8000, web points there; ask before killing servers.
- Commit/PR only when asked; branch from up-to-date `main`.
- Local app DB URLs in `.env` point at the Neon DB shared with prod: test migrations on a Neon
  branch (override APP_/ADMIN_DATABASE_URL in the environment), never on main without asking.
