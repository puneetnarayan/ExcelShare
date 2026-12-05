# Cloud-only setup: database, migrations and first Admin

Everything here is done from GitHub, Vercel and Neon in a browser. No local Node.js is needed.

## 1. Decision: Preview and Production share ONE Neon database

Neon project `Excel_tabulations`, branch `production`, is the single database for both environments.
Both Vercel environments get the **same pooled** `DATABASE_URL`. Consequences you have accepted:

- Anything Preview writes is real data that Production can read (and vice versa).
- A role password leak affects both environments.
- Production currently runs the Phase 1 build, which works with the schema before and after migration 0002.
  (0002 only adds columns with defaults.) Production's *Admin screens* do not exist until a release; Preview has them.

Safeguards built into the code to make a shared database safe:

| Safeguard | How it works |
|---|---|
| Preview writes **test records only** | Server-side, from `VERCEL_ENV=preview`: new vendor/category codes must start with `TEST_`, new user emails must end in `.test`. |
| Preview cannot change real records | Editing, deactivating, moving or resetting anything that is not a `TEST_` vendor / `.test` user / `TEST_` category is refused (403 `test_records_only`). Reads still work. |
| Visible warning | Preview builds show an amber "connected to the shared live database" banner. Production builds do not contain it. |
| Audit trail | Every audit record carries `deployEnv` (`preview` / `production` / `local`). |
| Demo Mode | Frontend-only: no API calls, no session, no user, no database access. A test fails if any demo-reachable file imports the API client or live modules. |
| No sample data | Nothing in this project inserts sample data. Migrations create empty tables. The first Admin is created by you. |
| Opt-out | `PREVIEW_ALLOW_NON_TEST_RECORDS=true` in Vercel **Preview** lifts the test-record rule (for real Admin work before a release). Leave it unset. |

## 1b. Connect Neon: exact steps

1. **Neon console** -> project `Excel_tabulations` -> branch `production` -> Connect. Pick the role and database; copy two strings:
   *pooled* (host contains `-pooler`) and *direct* (no `-pooler`). Note the endpoint id (`ep-...`, first part of the host) and the database name.
2. **Rotate first** if the old password may have been exposed: Neon -> Roles -> Reset password, then re-copy both strings. (Old password = old strings stop working.)
3. **Vercel** -> `excelshare` -> Settings -> Environment Variables:
   - `DATABASE_URL` = **pooled** string, environments **Preview** and **Production** (same value). Mark Sensitive.
   - `ADMIN_SETUP_SECRET` = random 32+ characters, environment **Preview only**, Sensitive.
   - Redeploying Production is **not** required now; the Production deployment is left exactly as it is. (Variable changes only reach a deployment when it is rebuilt.)
   - Redeploy the **Preview** (push or "Redeploy" on the Preview deployment) so it picks up the new values.
4. **GitHub** -> Settings -> Secrets and variables -> Actions -> New repository secret `DATABASE_URL_DIRECT` = the **direct** string.
5. **Verify the connection (read-only, no migration needed)**: open `https://<preview-url>/api/health/db`.
   Expect `{"status":"ok","database":"connected"}`. `503 ... "unavailable"` means the URL/password is wrong or Neon is unreachable.
6. **Dry run**: GitHub Actions -> *Database migration PLAN (read-only)* -> `expected_endpoint`, `expected_database` as noted in step 1.
   It makes a **read-only** connection and prints the target, which migrations are pending and which tables already exist. Send me that output.
7. Only after you approve the plan, and after the separate apply workflow has been made available (see section 2): run `mode=apply`, `confirm=apply-migrations`. Then verify with the plan again (expect "Pending: none"),
   open `https://<preview-url>/setup`, create the Admin, sign in, check the dashboard.

## 1c. Impact of each migration (read before approving)

All three are additive. None contains `DROP`, `DELETE`, `TRUNCATE` or data `UPDATE` statements, and none inserts rows.
`CREATE TABLE` (without `IF NOT EXISTS`) *fails* if a table of the same name already exists, so it cannot silently overwrite one;
the apply step additionally refuses a database that already contains tables it did not create.

| Migration | What it does to the shared database | Effect on Production (Phase 1 code) |
|---|---|---|
| `0000_initial_schema` | Creates 12 enum types and 20 empty tables (`users`, `vendors`, `vendor_members`, `sessions`, `departments`, `procurement_categories`, master/vendor workbook tables, `submissions`, `sync_jobs`, `activity_logs`, `cell_change_history`) with their keys and indexes. | Login now has tables to read; with no users nobody can sign in until the Admin exists. |
| `0001_audit_append_only` | Adds one function and two triggers that forbid UPDATE/DELETE/TRUNCATE on `activity_logs` and `cell_change_history` (audit rows become permanent). | None. |
| `0002_user_password_lifecycle` | Adds `users.must_change_password` (default false) and `users.password_changed_at` (nullable). | None: Phase 1 code ignores the columns. |

Not reversible by this project: there are no down-migrations. Roll back by restoring a Neon point-in-time/branch snapshot
(create a Neon branch of `production` right before applying so you have one).

## 2. Run migrations from GitHub

### 2a. Plan-only workflow (this branch)

**Actions -> "Database migration PLAN (read-only)" -> Run workflow.** Manual only (`workflow_dispatch`); it never runs on push.
It has **no apply option and no code path that writes**: the code does not import the Drizzle migrator, and every
query runs inside one `READ ONLY` PostgreSQL transaction (the database itself rejects writes). Tests enforce this.

One-time: **Settings -> Secrets and variables -> Actions -> New repository secret**
`DATABASE_URL_DIRECT` = the **direct** (non-pooled, no `-pooler`) Neon connection string. Never paste it anywhere else.

| Input | Meaning |
|---|---|
| `expected_endpoint` | the endpoint id you approved, e.g. `ep-cool-darkness-123456` (first part of the direct host) |
| `expected_database` | the database name you approved |

Before any connection is opened it checks: direct Neon host (not `-pooler`), and that the endpoint and database in the
secret equal what you typed. It then prints the endpoint, database, whether the migration history table exists, applied vs
pending migrations and the existing tables in `public` (names only, no row data), and ends with
`RESULT: PLAN ONLY | REFUSED | FAILED`, repeated in the run summary. The password is masked and never printed.

### 2b. Apply workflow (separate; writes to the database)

**Actions -> "Database migration APPLY (writes to the database)" -> Run workflow.** File: `.github/workflows/db-migration-apply.yml`.
Manual only (`workflow_dispatch`); no push, pull_request, deployment, workflow_run or schedule trigger. Inputs (all required):

| Input | Meaning |
|---|---|
| `expected_endpoint` | the endpoint id you approved (e.g. `ep-wandering-mouse-biobnom3`) |
| `expected_database` | the database name you approved (e.g. `neondb`) |
| `confirm` | type exactly `apply-migrations` |

Refused **before any connection is opened**: a missing secret, a non-Neon host, a **pooled** (`-pooler`) host, an endpoint or database
that differs from what you typed, a missing or wrong confirmation. At apply time it also refuses a database that already holds tables
this project did not create (that override is intentionally not offered here).
It reuses the existing migration files in `drizzle/` and the existing guard (`server/db/migration-safety.ts`); no migration is duplicated.
The log shows ref, commit, actor, endpoint, database, the pending migrations in order, the tables afterwards and a final
`RESULT: SUCCESS | FAILED | REFUSED`. The password is masked and never printed.

All pending migrations run in **one transaction** (all or nothing): if one fails, none of that run's schema changes are kept
(the empty `drizzle.__drizzle_migrations` bookkeeping table can remain; run the plan workflow to check). There is no automatic rollback of a
successful run: create a Neon restore point (branch of `production`) first.

**GitHub Environment protection (do this once, in the browser):** the job uses the environment `database-migration`.
Under **Settings -> Environments -> database-migration** add **Required reviewers** (yourself) and, under *Deployment branches*, allow only the
branch this workflow is run from. GitHub creates the environment on first use but with **no** protection until you add it. I cannot see or set this from here.

### 2c. Getting a workflow listed

GitHub lists a manual workflow in the Actions tab only once the file is on the repository's **default branch**.
Choose how to expose it deliberately; do not merge anything into `main` or `master-vendor-management` for this.
Anyone who can push a branch to this repository can edit a workflow and read repository secrets; keep write access tight.

## 3. Create the first Admin (Vercel Preview only)

1. Vercel -> Settings -> Environment Variables: add `ADMIN_SETUP_SECRET`, scope **Preview only**, type Sensitive,
   value = any random string of **32+ characters** (use a password manager). Redeploy the Preview.
2. Open `https://<your-preview-url>/setup`, enter the secret, Admin name, email, password and confirmation.
3. The account is created once; the page then reports "already completed". Sign in at `/login`.
4. Afterwards you may delete `ADMIN_SETUP_SECRET`.

The endpoint returns 404 on Production and anywhere VERCEL_ENV is not `preview`; the page is not even in Production bundles.
Wrong secrets are throttled (10 failures / 15 minutes). The CLI `npm run db:bootstrap-admin` remains available.
