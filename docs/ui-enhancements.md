# UI enhancements, package connections, storage usage, Excel copy by e-mail

**Package = master workbook.** The Cc list is stored per vendor + package (the assignment).

## Behaviour
- **Sidebar** is always visible on dashboard pages. ☰ collapses it to an icon rail; 📌 pins it open. Unpinned, it is a rail that opens (overlay) on hover. The choice is remembered in the browser (`bhq.sidebar`). Workbook editor pages keep their single Menu button.
- **Links** look like links (blue, underlined; orange on hover) and open in a **new tab**, which the browser brings to the front. One switch: `OPEN_LINKS_IN_NEW_TAB` in `src/components/ui/AppLink.tsx`.
- **Buttons**: pastel at rest, dark orange on hover, darker orange while pressed (`.btn-*` in `src/index.css`).
- **Dates** everywhere: `dd-mmm-yyyy hh:mm:ss` (`shared/format-datetime.ts`); e-mails use the Admin time zone (`NOTIFICATION_TIMEZONE`, default Asia/Kolkata). Editor header dates use the date part.
- **Compact**: base font 14 px and tighter paddings.
- **Package connections** (`/admin/connections`): vendor-wise packages, e-mail-wise packages, package-wise vendors and e-mails (To = vendor's e-mail, Cc, portal users).
- **Storage usage (MB)** (`/admin/storage`): vendor-wise and package-wise MB (stored row data, via `pg_column_size`; indexes/free space/users/audit are not attributed), this database's size, and Neon capacity of all projects.

## Excel copy by e-mail
After a vendor submits (checkbox, on by default) or later via **E-mail Excel copy**, the server builds the `.xlsx` from the saved data and e-mails it: **To** = the vendor's configured e-mail, **Cc** = the Cc list (comma-separated, set per vendor in *Assign vendors*). Duplicates within a minute are suppressed; `.test` / reserved addresses are never mailed; failures are logged and shown, never retried automatically (the file is not stored).

## Needs your action
1. **Migration `0006_assignment_cc_emails.sql`** (adds `vendor_assignments.cc_emails`) — apply through the guarded plan → apply workflow. (0003–0005 are also still pending if not yet applied.)
2. **Vendor e-mail delivery**: with the `onboarding@resend.dev` test sender, Resend only delivers to the account owner's own address; mail to vendors/Cc needs a verified sending domain in Resend and changing the `SENDER` constant in `server/services/notifications.ts`. No domain is verified in the Resend account today.
3. **Neon capacity**: add `NEON_API_KEY` (and `NEON_ORG_ID` if needed) in Vercel. Until then the page says it is not configured.

## Menus, e-mail button, compact sheets, logs (latest batch)
- **Click-away**: the page Menu and the Tools / Freeze / Colour dropdowns close on any click elsewhere (including on the grid) or Escape (`src/lib/use-click-away.ts`, capture phase because the spreadsheet canvas swallows events).
- **Admin e-mail**: notifications about a vendor's workbook (e.g. submitted) carry a pastel-orange button with black text, "Open vendor's file", linking to `/admin/vendor-workbooks/<id>`. Base URL = `APP_BASE_URL` if set, else the production domain (production) or the deployment's branch URL (Preview) from Vercel's system variables.
- **Tint** marks a cell only when its text/value/formula changes; font, colour, size etc. do not.
- **Compact toggle** (sheet toolbar): shrinks column widths and row heights to show more content. **Everyone** can also drag column widths / row heights while a tab is open (including vendors and admin viewing a vendor file); this is view-only, is never saved or submitted, and reverts on reload/close. Only the Admin's resizing inside the master workbook editor remains the saved layout.
- **E-mail ids** of the persons allotted a file (To, Cc, portal users) are shown in the Vendors list, the vendor page and the Master workbooks list.
- **Packages**: the UI says "Packages" instead of "Procurement categories".
- **Logs**: the dashboard shows the newest 100 entries, vendor actions by default, with a "show all" toggle. Only the newest 1000 are retained: pruning runs when the dashboard log is read and in the daily scheduled job.

## Also needs your action (this batch)
- **Migration `0007_audit_log_retention.sql`** (allows pruning of `activity_logs` only through `prune_activity_logs()`): apply through the guarded plan → apply workflow. Until applied, pruning is silently skipped.
- Optional `APP_BASE_URL` (e.g. your production domain) to control the e-mail link target.
