# Phase 9 - E-mail notifications & vendor activity tracking

## What the Admin receives (only to the Admin address, sender `onboarding@resend.dev`)
| Event | When | Dedupe key |
|---|---|---|
| Workbook opened | a vendor opens a workbook that nobody from that vendor had open | `visit-open:<visit>` |
| Workbook closed | the last tab closes (or the browser dies): opening time, closing time, time worked | `visit-close:<visit>` |
| Workbook submitted | vendor submits (each round once) | `submitted:<workbook>:<round>` |
| Not opened for N days | per vendor+workbook setting (Admin > Vendor activity) | `not-opened:<workbook>:<last-visit>:<period>` |

Every e-mail is first written to `notification_log` (unique dedupe key), then sent: a repeat can never be sent twice. Failures are stored (`FAILED`, error text, attempts) and retried by the scheduled job (max 5 attempts, 48 h). Sending never breaks a vendor request.

## How sessions are tracked
- Browser: per page-load random tab id, heartbeat every 30 s, `active` only if the tab is visible and there was keyboard/mouse/touch in the last 2 minutes, `end` sent with `keepalive` on page hide/unmount.
- Server (server time only): a *visit* = continuous period with >= 1 live tab. Two tabs share one visit; working time is credited once, capped at 45 s per heartbeat, only past `counted_until`.
- Reload within 20 s stays in the same visit (no spurious close/open e-mails).
- No heartbeat for 100 s = timed out; the close time is the **last heartbeat**, not when the server noticed. A heartbeat after a long sleep closes the old visit and starts a new one.
- The Admin's own view of a vendor workbook is never tracked.

## Admin screen: Vendor activity (`/admin/activity`)
Last opened, last closed (or "Open now"), total working time, number of sessions, submission status, per-row reminder days (1-365) with on/off, session history, e-mails sent (with errors) and a **Send test e-mail** button.

## Configuration (server-side only)
| Variable | Purpose |
|---|---|
| `RESEND_API_KEY` | already in Vercel; read only on the server |
| `NOTIFICATION_ADMIN_EMAIL` | optional recipient override (default: active Admin account email) |
| `NOTIFICATION_TIMEZONE` | optional, default `Asia/Kolkata` |
| `CRON_SECRET` | **new, required for the scheduled job** (16+ random chars) |

`.test` / `example.*` addresses are never e-mailed (they are logged as `SKIPPED`). Preview e-mails get a `[preview]` subject prefix.

## Scheduled job
`vercel.json` runs `GET /api/admin/cron/notifications` daily at 03:00 UTC (Vercel Cron runs on **Production deployments only**). It closes timed-out visits, sends due reminders and retries failed e-mails. Close e-mails are also sent opportunistically whenever any vendor/Admin request touches the system, but a quiet system needs the job; a more frequent schedule (e.g. every 5 minutes) needs a Vercel plan that allows it.

## Database
Migration `0005_workbook_activity_notifications.sql` (additive: 4 new tables) must be applied via the guarded plan -> apply workflows **before** this version is used. Until then the tracking endpoints answer `migration_required` and the vendor page keeps working normally.

## Known limits
- Resend's `onboarding@resend.dev` sender can deliver only to the e-mail of the Resend account owner (verify in Resend docs/dashboard); use a verified domain for other recipients.
- Working time is activity-based: reading without touching mouse/keyboard for 2 minutes is not counted; each idle->active transition can over-credit up to one heartbeat (<= 30 s).
- A notification skipped because no key/recipient was configured is not re-sent later.
