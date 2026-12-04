# BHQ Master-to-Multiple-Vendor Management System

Web application for the **BHQ department at JSW Steel**. An Admin creates a master
workbook per procurement category (PLC, CCTV, Transformers, …), assigns multiple vendors,
and each vendor gets an independent workbook to fill in. Master changes synchronise to
vendor workbooks **without ever overwriting vendor responses**.

> **Phase 1 status (foundation).** Implemented: project scaffold, enterprise UI shell,
> secure authentication/authorization, database schema + migrations, Neon connection
> layer, API/validation foundation. **Not yet implemented:** spreadsheet engine, master →
> vendor synchronisation, submissions workflow, comparison view, Excel/PDF export, email.
> Screens other than Login show **clearly labelled sample data** (`src/sample-data`).
>
> **The database has not been connected in development of this phase.** Migrations were
> validated against an in-memory PostgreSQL (PGlite), *not* Neon. Run `npm run db:check`
> yourself; only its `Connection test: SUCCESS` line means the database is reachable.

## Stack
React 19 · TypeScript · Vite · Tailwind CSS 4 · React Router · Vercel Functions (Node.js)
· Neon PostgreSQL · Drizzle ORM · Zod · Vitest. Resend (email) is planned for a later phase.

## Project structure
```
api/                 Vercel Functions - one-line wrappers around server/routes
server/
  config/            environment access (never imported by the browser)
  db/                Neon connection (client.ts) + Drizzle schema (schema/*.ts)
  auth/              password hashing, sessions, cookies
  authz/             permission matrix + cross-vendor access checks
  http/              route wrapper: auth, CSRF, validation, errors
  routes/            endpoint definitions + manifest (index.ts)
  services/          business logic (auth, vendors, audit)
shared/              Zod schemas + constants used by both browser and server
src/                 React app: pages/, components/{ui,layout,spreadsheet}, auth/, sample-data/
drizzle/             SQL migrations (+ drizzle-kit metadata)
scripts/             db-check, guard-migration-url, bootstrap-admin, check-secrets, dev-api
tests/               Vitest (PGlite-backed API, authz and schema-integrity tests)
docs/                database.md, security.md, spreadsheet-evaluation.md
```

## Prerequisites
Node.js 22.x, npm 10+, a Neon project (https://console.neon.tech).

## Local setup
```bash
npm ci
cp .env.example .env     # then edit .env and paste your POOLED Neon connection string
```
`.env` is git-ignored. **Never commit it and never paste a connection string into code,
issues or chat.**

## Environment variables
| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | server only (Vercel env + local `.env`) | Neon PostgreSQL connection string. **The only database variable.** |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | one-off, inline | Used only by `npm run db:bootstrap-admin`. Not needed on Vercel. |
| `API_PORT` | optional, local dev | Port for the local API server (default 3000). |

`DATABASE_URL` has no `VITE_` prefix, so Vite never bundles it into browser code;
`npm run check:secrets` verifies this against the built bundle.

## Database setup (Neon)
Neon offers two endpoints per branch; use each for what it is suited to. Both use the
same variable name, `DATABASE_URL`:

| Use | Connection string | Why |
|---|---|---|
| **Application runtime** (Vercel, `npm run dev:api`) | **Pooled** (host contains `-pooler`) | Many short-lived serverless invocations share a connection pool |
| **Migrations** (`db:migrate`) | **Direct** (no `-pooler`) | DDL and session features are safest on a direct connection |

1. In the Neon console choose your branch → **Connect** and copy both strings.
2. Put the **pooled** string in `.env` as `DATABASE_URL` (runtime).
3. Run migrations with the **direct** string, passed inline for that one command:
   ```bash
   DATABASE_URL="<direct connection string>" npm run db:migrate
   ```
   `db:migrate` first runs a guard that **refuses a pooled host** (override only
   deliberately with `ALLOW_POOLED_MIGRATIONS=1`). The pooled-host check is a heuristic
   based on `-pooler` in the host name.
4. Test the real connection (uses whatever `DATABASE_URL` is set; pooled is fine):
   ```bash
   npm run db:check
   ```
   It prints the host, whether the endpoint looks pooled, `Connection test: SUCCESS` only
   after a real round-trip, and how many migrations are applied. It never prints credentials.
5. Create the first administrator (credentials come from the environment, not from files):
   ```bash
   ADMIN_EMAIL="you@example.com" ADMIN_NAME="Your Name" npm run db:bootstrap-admin   # omit ADMIN_PASSWORD to get a one-time temporary password
   ```
   Idempotent; an existing account is never overwritten. Also creates the `BHQ` department.

Changing the schema: edit `server/db/schema/*.ts`, run `npm run db:generate`, review the
generated SQL in `drizzle/`, commit it, then apply it with the direct URL as above.
Migration `0001_audit_append_only.sql` is hand-written (audit-table triggers).

## Running locally
Two terminals:
```bash
npm run dev:api    # API on http://localhost:3000 (reads DATABASE_URL from .env)
npm run dev        # UI on http://localhost:5173, proxies /api to the API
```
Open http://localhost:5173 and sign in with the account you seeded. (`vercel dev` should
also work but was **not** tested here.)

## Explore Demo (preview environments only)
The login page shows an **Explore Demo** button that opens a read-only tour of the UI at
`/demo/*`, so the interface can be reviewed without an account or email verification.

* **It is not an authentication bypass.** It creates no session, no cookie, no user and no
  permissions; the server has no knowledge of it. All `/api` protection is unchanged, so
  protected endpoints still answer `401` from inside the demo.
* **Frontend sample data only.** Demo pages make no network requests and show only
  `src/sample-data`, never database records or the signed-in user.
* **Never in Production.** Availability is decided at **build time** (`shared/demo-mode.ts`
  via `vite.config.ts`) and fails closed: on for Vercel `preview`/`development` and the local
  dev server; off for `production`, for any unrecognised `VERCEL_ENV`, and by default.
  `VITE_DEMO_MODE=false` turns it off anywhere; `VITE_DEMO_MODE=true` opts in a non-Vercel
  build. In a disabled build the button, routes and demo code are removed from the bundle
  (`/demo` is then a 404 page), and `DemoApp` re-checks at runtime and redirects to `/login`.
* If the Vercel project's "Automatically expose System Environment Variables" setting is off,
  `VERCEL_ENV` is invisible to the build and the demo stays **off** (fail closed). Either enable
  that setting or set `VITE_DEMO_MODE=true` for the **Preview** scope only.

## Quality checks
```bash
npm run typecheck      # tsc -b (app, server and tooling projects)
npm run lint           # ESLint
npm test               # Vitest: 58 tests on in-memory PostgreSQL (PGlite) - not Neon
npm run build          # type-check + production build to dist/
npm run check:secrets  # scan tracked files and dist/ for credential leaks
```

## Deploying to Vercel
1. Import the GitHub repository in Vercel. `vercel.json` already sets framework `vite`,
   `npm ci`, `npm run build`, output `dist`, an SPA fallback that excludes `/api`, and
   security headers. Node.js 22.x is requested via `engines`.
2. In **Project Settings → Environment Variables** add `DATABASE_URL` (the **pooled**
   string) for Production and Preview. If you use the Neon ↔ Vercel integration, check what
   variables it creates; this app reads only `DATABASE_URL`.
3. Apply migrations **before** the first deployment that needs them, from your machine or CI
   using the direct URL (see above). Migrations are intentionally **not** run in the Vercel
   build, so a build can never alter the database.
4. Deploy a **Preview** first and open `/api/health/db`: `{"database":"connected"}` is the
   real round-trip check (HTTP 503 `unavailable` otherwise).

Each file under `api/` becomes its own Vercel Function using the Web-handler form
(`export default { fetch(request) }`). The route list lives in `server/routes/index.ts`;
`tests/api-manifest.test.ts` fails if a route has no `api/` file.
**Not verified in this phase:** an actual `vercel build`/deployment (Vercel CLI unavailable).
Check the first preview deployment, in particular that the TypeScript `.js`-suffixed
relative imports in `api/` and `server/` resolve in Vercel's build.

## API (Phase 1)
| Method & path | Access | Notes |
|---|---|---|
| `GET /api/health` | public | Liveness only; reports `database: "not_checked"` |
| `GET /api/health/db` | public | Real `select 1`; `connected` or 503 `unavailable` (no error details) |
| `POST /api/auth/login` | public | Zod-validated; sets session cookie |
| `POST /api/auth/logout` | session | Revokes the session server-side |
| `GET /api/auth/me` | session | Current user + vendor |
| `GET /api/vendors` | ADMIN | List vendors |
| `POST /api/vendors` | ADMIN | Create vendor (audited, 409 on duplicate code) |

Errors are JSON: `{ "error": { "code", "message", "details?", "requestId" } }`.
See `docs/security.md` for the authentication and authorization design.

## Known limitations
* No spreadsheet engine, sync, submissions, comparison, export or email yet (later phases).
* The demo (see above) is a UI preview only; nothing in it is saved.
* UI pages other than Login show **sample data**; only `/api/auth/*` and `/api/vendors` exist.
* No password reset/change, no vendor-user creation UI/API, no MFA, no per-IP rate limiting.
* One database connection is opened per API request (lazy; see `server/db/client.ts`);
  reuse across invocations is a possible later optimisation.
* Vercel deployment and a live Neon connection are unverified until you run them.


## Phase 2A - Admin management (live, Neon-backed)

Real Admin screens (dashboard, vendors, vendor users, procurement categories, read-only master workbooks) backed by the database. Demo Mode keeps its own sample pages.

- **Migration `0002_user_password_lifecycle`** adds `users.must_change_password` and `users.password_changed_at` (additive; existing rows default to `false`). Apply it with the direct Neon URL **only after approval**, see `docs/database.md`.
- **First Admin**: one-time `npm run db:bootstrap-admin` run by someone holding the database credentials. There is no signup or bootstrap HTTP endpoint; it refuses to run if any Admin exists.
- **Vendor users** are created only by the Admin, get a server-generated one-time temporary password (shown once, never emailed/stored/logged) and must change it at first sign-in. Email features are postponed.
- **API**: `/api/admin/*` is served by one catch-all function (`api/admin/[...path].ts`) to keep the function count low; `/api/auth/change-password`, `/api/vendor/me` are separate functions.


## Cloud-only operations (no local Node.js)

See [`docs/cloud-setup.md`](docs/cloud-setup.md): separating Preview/Production databases, the manual
GitHub Actions migration workflow (`DATABASE_URL_DIRECT` secret, `plan`/`apply`, target safeguards) and the
Preview-only `/setup` page for the first Admin (`ADMIN_SETUP_SECRET`).

## Phase 4: Master Workbook Engine

Admin-only creation and editing of Excel-style master workbooks (worksheets, typed columns, rows, cells) with stable
ids, archive instead of delete, audit trail and cell history. See [docs/phase-4-master-workbooks.md](docs/phase-4-master-workbooks.md)
for the data model, API and how migration `0003` is applied through the guarded workflows.
