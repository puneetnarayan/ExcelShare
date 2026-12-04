# Security architecture (Phase 1 foundation)

## Authentication
* **Passwords:** scrypt (Node built-in, no native add-on) with a 16-byte random salt;
  parameters N=2^16, r=8, p=2 stored inside each hash (`scrypt$N$r$p$salt$hash`), so they
  can be raised later (`needsRehash` upgrades on next login). Comparison is constant-time.
  **Verify the parameters against the current OWASP Password Storage Cheat Sheet before
  production**; Argon2id is the preferred algorithm if a maintained prebuilt binding is
  acceptable for the deployment.
* **New-password policy:** 12-128 characters (`shared/schemas/auth.ts`). Login accepts any
  non-empty value so policy changes never block sign-in.
* **Sessions:** 32 random bytes in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` + the
  `__Host-` prefix on HTTPS). Only the SHA-256 of the token is stored. 8 h sliding idle
  timeout, 7 day absolute cap, server-side revocation on logout. A deactivated user or a
  suspended/archived vendor invalidates existing sessions on the next request.
* **Brute force:** generic error for unknown email / wrong password / inactive account;
  a dummy hash check equalises timing; 5 consecutive failures lock the account for
  15 minutes (trade-off: an attacker can lock a known address - accepted over unlimited
  guessing). There is **no per-IP rate limiting yet** (recommended: Vercel Firewall rate
  limits on `/api/auth/login`).
* Every login success / failure / lockout is written to `activity_logs`.

## Authorization (always server-side)
* `server/authz/permissions.ts`: deny-by-default role → permission matrix. Each endpoint
  declares a `policy` (`public`, `authenticated`, or `{ permission }`) and the route
  wrapper enforces it **before** the handler runs.
* `server/authz/vendor-access.ts`: resource-level isolation. Vendor roles can only reach
  their own vendor's workbooks; a violation returns **404**, not 403, so the existence of
  other vendors' data is not disclosed. Tested in `tests/api-auth.test.ts`.
* The React route guards only improve UX; the browser tests confirm the API returns 403
  even when the UI is bypassed.

## Request handling
* All JSON bodies are validated with Zod; unknown keys are stripped; size limit 1 MB;
  `Content-Type` must be `application/json`.
* **CSRF:** cookie-authenticated unsafe methods (POST/PUT/PATCH/DELETE) must carry an
  `Origin` equal to the request host (or `Sec-Fetch-Site: same-origin`).
* Errors never include stack traces, SQL, driver messages or connection details; every
  response carries a request id that is logged server-side.
* Responses use `Cache-Control: no-store`. `vercel.json` adds CSP, HSTS, `X-Frame-Options`,
  `X-Content-Type-Options`, `Referrer-Policy` and `Permissions-Policy` for the SPA.

## Secrets
* `DATABASE_URL` is read only in `server/` and `scripts/`; the Vite build exposes only
  `VITE_*` variables (none are defined). `npm run check:secrets` scans tracked files and the
  built bundle for connection strings, key patterns and `.env` files.
* `.env*` is git-ignored except `.env.example` (placeholders only).

## Not yet implemented (tracked for later phases)
Password reset / change, vendor-user invitation by email (Resend), MFA, per-IP rate limits,
audit-log viewer, dependency/secret scanning in CI, and a production CSP review once the
spreadsheet library is chosen (it may need adjusted `style-src`/`worker-src`).
