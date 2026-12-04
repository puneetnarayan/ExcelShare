# Cloud-only setup: database, migrations and first Admin

Everything here is done from GitHub, Vercel and Neon in a browser. No local Node.js is needed.

## 1. Keep Preview and Production on different databases

Neon: project `Excel_tabulations` currently has a **single** branch, `production`. Vercel keeps a
separate `DATABASE_URL` entry per environment, but with only one Neon branch available any value
you set points at that same database. Whether Preview and Production hold the *same* value cannot
be read back (Vercel stores them as Sensitive), so treat them as shared until you have done this:

1. Neon console -> project -> **Branches -> Create branch**: name `preview`, parent `production`.
   (Copy-on-write; the parent is empty today.) It gets its own endpoint host.
2. A child branch starts with the **same role passwords** as its parent. In the `preview` branch,
   **reset the role's password** (Roles -> Reset password) so Preview credentials differ from
   Production's. Check afterwards that `production` still works with its own URL (Neon docs say
   branch role passwords are independent after creation; verify rather than assume).
3. Vercel -> Settings -> Environment Variables:
   - `DATABASE_URL`, scope **Preview only** = the `preview` branch **pooled** URL (host contains `-pooler`).
   - `DATABASE_URL`, scope **Production only** = the `production` branch pooled URL. Leave Production unchanged until you approve a release.
   - Untick Preview from any variable that currently covers both.
4. Stronger isolation, if you want it: a second Neon *project* for Preview instead of a branch.

## 2. Run migrations from GitHub

Workflow: **Actions -> "Database migration (manual)" -> Run workflow**. It never runs on push.

One-time: **Settings -> Secrets and variables -> Actions -> New repository secret**
`DATABASE_URL_DIRECT` = the **direct** (non-pooled, no `-pooler`) Neon connection string of the branch you
want to migrate. Start with the `preview` branch. Never paste it anywhere else.

Inputs:

| Input | Meaning |
|---|---|
| `mode` | `plan` (default, read-only) or `apply` |
| `expected_endpoint` | the endpoint id you approved, e.g. `ep-cool-darkness-123456` (first part of the direct host) |
| `expected_database` | the database name you approved |
| `confirm` | for `apply` only: type `apply-migrations` |
| `allow_existing_tables` | leave unchecked; only for a database that already has foreign tables |

Safeguards (checked **before** any connection is opened): the URL must be a direct Neon host; the
endpoint and database in the secret must equal what you typed; `apply` needs the confirmation phrase.
At apply time it also refuses a database that already contains tables not created by these migrations.
The log shows target host, database, applied/pending migrations and a final
`RESULT: SUCCESS | FAILED | REFUSED | PLAN ONLY`, repeated in the run summary. The password is masked and never printed.

Always run `plan` first and read the target it prints. Switching targets (preview -> production) means
changing the `DATABASE_URL_DIRECT` secret value; the endpoint check stops you running against the wrong one.

Caveats: (a) GitHub lists a manual workflow in the Actions tab only once the file is on the repository's
**default branch**; if it does not appear, ask me and we will decide how to get it there (I will not touch `main`).
(b) Anyone who can push a branch to this repository can edit a workflow and read repository secrets;
keep repository write access tight. Optionally add required reviewers to the `database-migration` environment.

## 3. Create the first Admin (Vercel Preview only)

1. Vercel -> Settings -> Environment Variables: add `ADMIN_SETUP_SECRET`, scope **Preview only**, type Sensitive,
   value = any random string of **32+ characters** (use a password manager). Redeploy the Preview.
2. Open `https://<your-preview-url>/setup`, enter the secret, Admin name, email, password and confirmation.
3. The account is created once; the page then reports "already completed". Sign in at `/login`.
4. Afterwards you may delete `ADMIN_SETUP_SECRET`.

The endpoint returns 404 on Production and anywhere VERCEL_ENV is not `preview`; the page is not even in Production bundles.
Wrong secrets are throttled (10 failures / 15 minutes). The CLI `npm run db:bootstrap-admin` remains available.
