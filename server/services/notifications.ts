import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { formatDateTime } from '../../shared/format-datetime.js';
import { notificationLog, users, vendorWorkbooks, vendors } from '../db/schema/index.js';

/**
 * Admin e-mail notifications through Resend.
 *
 *  - The API key is read from RESEND_API_KEY on the server only. It is never logged, never put in
 *    an error message, never stored and never sent to the browser.
 *  - Every notification is written to `notification_log` (UNIQUE dedupe key) BEFORE it is sent, so
 *    the same event can never produce two e-mails, even with concurrent requests or retried cron runs.
 *  - Sending NEVER throws into the caller: a vendor's save/submit/heartbeat must not fail because an
 *    e-mail could not be sent. Failures are logged and retried by the scheduled job.
 *  - Recipients are only the Admin account(s) (or NOTIFICATION_ADMIN_EMAIL when set). Mail to anyone else (vendors) is switched off
 *    until VENDOR_MAIL=on is set in the environment: see `vendorMailOn`.
 */

export const SENDER = 'BHQ Vendor Portal <no-reply@pnapp.in>';
const RESEND_URL = 'https://api.resend.com/emails';
export const MAX_ATTEMPTS = 5;
/** A PENDING row older than this means the function died between "claimed" and "sent". */
const PENDING_RETRY_AFTER_MS = 5 * 60_000;
const RETRY_WINDOW_MS = 48 * 3_600_000;

export interface OutgoingEmail {
  to: string[];
  cc?: string[];
  attachments?: { filename: string; content: Buffer }[];
  subject: string;
  html: string;
  text: string;
  /** Sent as Resend's Idempotency-Key so a retry after an ambiguous failure cannot double-send. */
  idempotencyKey: string;
}
export interface EmailTransport {
  send(message: OutgoingEmail): Promise<{ id: string | null }>;
}

/** Resend REST transport. `fetchImpl` is injectable for tests. */
export function resendTransport(apiKey: string, fetchImpl: typeof fetch = fetch): EmailTransport {
  return {
    async send(message) {
      const res = await fetchImpl(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': message.idempotencyKey.slice(0, 256),
        },
        body: JSON.stringify({
          from: SENDER,
          to: message.to,
          ...(message.cc?.length ? { cc: message.cc } : {}),
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(message.attachments?.length ? { attachments: message.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })) } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => null)) as { id?: string; message?: string; name?: string } | null;
      if (!res.ok) {
        // Only the provider's own error text; the request (and so the key) is never echoed.
        throw new Error(`Resend responded ${res.status}${body?.name ? ` ${body.name}` : ''}${body?.message ? `: ${body.message}` : ''}`.slice(0, 300));
      }
      return { id: body?.id ?? null };
    },
  };
}

let testTransport: EmailTransport | null | undefined;
/** Tests only: replaces the transport (null = behave as if no API key is configured). */
export function setEmailTransportForTests(t: EmailTransport | null | undefined): void {
  testTransport = t;
}
function getTransport(env: NodeJS.ProcessEnv): EmailTransport | null {
  if (testTransport !== undefined) return testTransport;
  const key = env.RESEND_API_KEY?.trim();
  return key ? resendTransport(key) : null;
}

/** Addresses that must never receive real mail (test records and reserved domains). */
const UNDELIVERABLE = /\.(test|invalid|example|localhost)$|@example\.(com|org|net)$/i;

/** Admin recipients; with a department: its own administrators and the super admin (no department). */
export async function resolveRecipients(db: Database, env: NodeJS.ProcessEnv = process.env, departmentId: string | null = null): Promise<string[]> {
  const override = env.NOTIFICATION_ADMIN_EMAIL?.trim();
  const list = override
    ? override.split(/[,;]/).map((s) => s.trim()).filter(Boolean)
    : (await db.select({ email: users.email }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true), departmentId ? or(isNull(users.departmentId), eq(users.departmentId, departmentId)) : undefined))).map((r) => r.email);
  return [...new Set(list.map((e) => e.toLowerCase()))].filter((e) => !UNDELIVERABLE.test(e));
}

/** Mail to vendors is off for now (the user's decision). Setting VENDOR_MAIL=on in the hosting environment switches it on. */
export const vendorMailOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.VENDOR_MAIL?.trim().toLowerCase() === 'on';
export const VENDOR_MAIL_OFF = 'E-mail to vendors is switched off, so nothing was sent. Only administrators receive mail.';
/** While mail to vendors is off: only the addresses that belong to an active Admin account (or the configured Admin address). */
async function permitted(db: Database, addresses: string[], env: NodeJS.ProcessEnv): Promise<string[]> {
  if (!addresses.length || vendorMailOn(env)) return addresses;
  const admins = (await db.select({ email: users.email }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true)))).map((r) => r.email.toLowerCase());
  const extra = (env.NOTIFICATION_ADMIN_EMAIL ?? '').split(/[,;]/).map((x) => x.trim().toLowerCase());
  return addresses.filter((a) => admins.includes(a) || extra.includes(a));
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

/** Times are shown in the Admin's time zone (default IST) with the zone named, so they are unambiguous. */
export function formatTime(d: Date, env: NodeJS.ProcessEnv = process.env): string {
  const timeZone = env.NOTIFICATION_TIMEZONE?.trim() || 'Asia/Kolkata';
  try {
    return `${formatDateTime(d, timeZone)} (${timeZone})`;
  } catch {
    return `${d.toISOString()} (UTC)`;
  }
}

export interface Notification {
  /** Stable per real-world event, e.g. `visit-open:<visitId>`. */
  dedupeKey: string;
  type: 'WORKBOOK_OPENED' | 'WORKBOOK_SUBMITTED' | 'WORKBOOK_CLOSED' | 'WORKBOOK_NOT_OPENED' | 'TEST';
  subject: string;
  /** Label/value rows shown in the message. */
  heading: string;
  facts: [string, string][];
  note?: string;
  vendorWorkbookId?: string | null;
  visitId?: string | null;
  /** Overrides the default button (link to the vendor's file for the Admin). */
  href?: string;
  hrefLabel?: string;
}

const envPrefix = (env: NodeJS.ProcessEnv) => (env.VERCEL_ENV && env.VERCEL_ENV !== 'production' ? `[${env.VERCEL_ENV}] ` : '');

/** Where the e-mail links point: APP_BASE_URL, else the production domain / this deployment's branch URL (Vercel system variables). */
export function appBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.APP_BASE_URL?.trim().replace(/\/+$/, '');
  if (explicit) return /^https?:\/\//i.test(explicit) ? explicit : `https://${explicit}`;
  const host = env.VERCEL_ENV === 'production' ? env.VERCEL_PROJECT_PRODUCTION_URL : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
  return host?.trim() ? `https://${host.trim()}` : null;
}

/** Plain, quiet layout: white card, grey text, one pastel-orange button with black text (table-based so mail clients render it). */
function render(n: Notification, env: NodeJS.ProcessEnv) {
  const subject = `${envPrefix(env)}${n.subject}`.slice(0, 200);
  const base = appBaseUrl(env);
  const link = n.href ?? (n.vendorWorkbookId && n.type !== 'TEST' && base ? `${base}/admin/vendor-workbooks/${n.vendorWorkbookId}` : null);
  const label = n.hrefLabel ?? "Open vendor's file";
  const rows = n.facts
    .map(([k, v]) => `<tr><td style="padding:7px 16px 7px 0;color:#6b7280;font-size:13px;white-space:nowrap;vertical-align:top;border-bottom:1px solid #f0f0f0">${escapeHtml(k)}</td><td style="padding:7px 0;color:#111827;font-size:14px;font-weight:600;border-bottom:1px solid #f0f0f0">${escapeHtml(v)}</td></tr>`)
    .join('');
  const button = link
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 4px"><tr><td bgcolor="#fed7aa" style="background-color:#fed7aa;border:1px solid #fdba74;border-radius:6px"><a href="${escapeHtml(link)}" target="_blank" style="display:inline-block;padding:11px 22px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:600;color:#000000;text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;padding:24px 12px;background:#f4f5f7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px"><tr><td style="padding:26px 28px;font-family:Arial,Helvetica,sans-serif;color:#111827"><p style="margin:0 0 4px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#9ca3af">BHQ Vendor Management</p><h1 style="margin:0 0 16px;font-size:19px;line-height:1.3;color:#111827">${escapeHtml(n.heading)}</h1><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border-top:1px solid #f0f0f0">${rows}</table>${n.note ? `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#4b5563">${escapeHtml(n.note)}</p>` : ''}${button}</td></tr><tr><td style="padding:14px 28px;border-top:1px solid #f0f0f0;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#9ca3af">Automatic notification from the BHQ vendor portal. Please do not reply.</td></tr></table></td></tr></table></body></html>`;
  const text = `${n.heading}\n\n${n.facts.map(([k, v]) => `${k}: ${v}`).join('\n')}${n.note ? `\n\n${n.note}` : ''}${link ? `\n\n${label}: ${link}` : ''}\n\nBHQ Vendor Management - automatic notification`;
  return { subject, html, text };
}

export type NotifyResult = 'sent' | 'duplicate' | 'failed' | 'skipped';

const log = (level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown>) =>
  console[level](`[notify] ${msg} ${JSON.stringify(fields)}`);

/** Attempts to deliver one already-claimed log row and records the outcome. Never throws. */
async function deliver(db: Database, row: { id: string; dedupeKey: string; type: string; subject: string; html: string; text: string; attempts: number; vendorWorkbookId?: string | null }, env: NodeJS.ProcessEnv): Promise<NotifyResult> {
  try {
    const transport = getTransport(env);
    if (!transport) {
      await db.update(notificationLog).set({ status: 'SKIPPED', lastError: 'RESEND_API_KEY is not configured', attempts: row.attempts + 1 }).where(eq(notificationLog.id, row.id));
      log('warn', 'skipped: RESEND_API_KEY is not configured', { type: row.type, key: row.dedupeKey });
      return 'skipped';
    }
    let departmentId: string | null = null;
    if (row.vendorWorkbookId) {
      const [d] = await db.select({ d: vendors.departmentId }).from(vendorWorkbooks).innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId)).where(eq(vendorWorkbooks.id, row.vendorWorkbookId)).limit(1);
      departmentId = d?.d ?? null;
    }
    const to = await resolveRecipients(db, env, departmentId);
    if (!to.length) {
      await db.update(notificationLog).set({ status: 'SKIPPED', lastError: 'No deliverable Admin e-mail address', attempts: row.attempts + 1 }).where(eq(notificationLog.id, row.id));
      log('warn', 'skipped: no deliverable Admin recipient', { type: row.type, key: row.dedupeKey });
      return 'skipped';
    }
    const { id } = await transport.send({ to, subject: row.subject, html: row.html, text: row.text, idempotencyKey: row.dedupeKey });
    await db.update(notificationLog).set({ status: 'SENT', sentAt: new Date(), providerId: id, lastError: null, attempts: row.attempts + 1 }).where(eq(notificationLog.id, row.id));
    log('info', 'sent', { type: row.type, key: row.dedupeKey, recipients: to.length });
    return 'sent';
  } catch (err) {
    const message = (err instanceof Error ? err.message : 'unknown error').slice(0, 300);
    try {
      await db.update(notificationLog).set({ status: 'FAILED', lastError: message, attempts: row.attempts + 1 }).where(eq(notificationLog.id, row.id));
    } catch {
      /* the original failure is already logged below */
    }
    log('error', 'send failed', { type: row.type, key: row.dedupeKey, attempt: row.attempts + 1, error: message });
    return 'failed';
  }
}

/** Claims the dedupe key, then sends. Safe to call from request handlers: never throws. */
export async function notifyAdmin(db: Database, n: Notification, env: NodeJS.ProcessEnv = process.env): Promise<NotifyResult> {
  try {
    const msg = render(n, env);
    const [claimed] = await db
      .insert(notificationLog)
      .values({ dedupeKey: n.dedupeKey, type: n.type, vendorWorkbookId: n.vendorWorkbookId ?? null, visitId: n.visitId ?? null, subject: msg.subject, html: msg.html, text: msg.text })
      .onConflictDoNothing({ target: notificationLog.dedupeKey })
      .returning();
    if (!claimed) {
      log('info', 'duplicate suppressed', { type: n.type, key: n.dedupeKey });
      return 'duplicate';
    }
    return await deliver(db, claimed, env);
  } catch (err) {
    log('error', 'could not record notification', { type: n.type, key: n.dedupeKey, error: err instanceof Error ? err.message.slice(0, 300) : 'unknown' });
    return 'failed';
  }
}

/** Retries FAILED rows and PENDING rows orphaned by a crashed function. Returns how many were sent. */
export async function retryNotifications(db: Database, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): Promise<{ attempted: number; sent: number }> {
  const rows = await db
    .select()
    .from(notificationLog)
    .where(
      and(
        lt(notificationLog.attempts, MAX_ATTEMPTS),
        // Vendor copies carry an attachment that is not stored here and go to vendors, not the Admin: never auto-retried.
        sql`${notificationLog.type} not in ('SUBMISSION_COPY', 'MASTER_CHANGE')`,
        sql`${notificationLog.createdAt} > ${new Date(now.getTime() - RETRY_WINDOW_MS)}`,
        or(
          eq(notificationLog.status, 'FAILED'),
          and(eq(notificationLog.status, 'PENDING'), lt(notificationLog.updatedAt, new Date(now.getTime() - PENDING_RETRY_AFTER_MS))),
        ),
      ),
    )
    .limit(50);
  let sent = 0;
  for (const row of rows) if ((await deliver(db, row, env)) === 'sent') sent++;
  return { attempted: rows.length, sent };
}

export async function recentNotifications(db: Database, vendorWorkbookIds: string[], limit = 30) {
  if (!vendorWorkbookIds.length) return [];
  return db
    .select({ id: notificationLog.id, type: notificationLog.type, status: notificationLog.status, subject: notificationLog.subject, attempts: notificationLog.attempts, lastError: notificationLog.lastError, createdAt: notificationLog.createdAt, sentAt: notificationLog.sentAt, vendorWorkbookId: notificationLog.vendorWorkbookId })
    .from(notificationLog)
    .where(inArray(notificationLog.vendorWorkbookId, vendorWorkbookIds))
    .orderBy(sql`${notificationLog.createdAt} desc`)
    .limit(limit);
}

/**
 * Sends one e-mail to explicit recipients (used for the vendor's copy of a submitted workbook). Same guarantees as
 * notifyAdmin: the dedupe key is claimed first, the outcome is logged, and it never throws. Addresses on reserved/test
 * domains are dropped, so a Preview with TEST_ records cannot mail anyone real by accident.
 */
export async function sendDirect(
  db: Database,
  m: { dedupeKey: string; type: string; subject: string; heading: string; facts: [string, string][]; note?: string; to: string[]; cc: string[]; attachments?: { filename: string; content: Buffer }[]; vendorWorkbookId: string; href?: string; hrefLabel?: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ result: NotifyResult; to: string[]; cc: string[]; error?: string }> {
  const wanted = [...new Set(m.to.map((e) => e.toLowerCase()))].filter((e) => !UNDELIVERABLE.test(e));
  let to = wanted;
  let cc = [...new Set(m.cc.map((e) => e.toLowerCase()))].filter((e) => !UNDELIVERABLE.test(e) && !to.includes(e));
  const msg = render({ ...m, type: 'TEST' }, env);
  try {
    to = await permitted(db, wanted, env);
    cc = await permitted(db, cc, env);
    const [claimed] = await db
      .insert(notificationLog)
      .values({ dedupeKey: m.dedupeKey, type: m.type, vendorWorkbookId: m.vendorWorkbookId, subject: msg.subject, html: msg.html, text: msg.text })
      .onConflictDoNothing({ target: notificationLog.dedupeKey })
      .returning();
    if (!claimed) return { result: 'duplicate', to, cc };
    const finish = async (status: 'SENT' | 'FAILED' | 'SKIPPED', lastError: string | null, providerId: string | null = null) =>
      db.update(notificationLog).set({ status, lastError, providerId, attempts: 1, ...(status === 'SENT' ? { sentAt: new Date() } : {}) }).where(eq(notificationLog.id, claimed.id));
    const transport = getTransport(env);
    if (!transport) {
      await finish('SKIPPED', 'RESEND_API_KEY is not configured');
      return { result: 'skipped', to, cc, error: 'E-mail is not configured on the server' };
    }
    if (!to.length && wanted.length) {
      await finish('SKIPPED', VENDOR_MAIL_OFF);
      return { result: 'skipped', to, cc, error: VENDOR_MAIL_OFF };
    }
    if (!to.length) {
      await finish('SKIPPED', 'No deliverable To address');
      return { result: 'skipped', to, cc, error: 'The vendor e-mail address is a test/reserved address, so nothing was sent' };
    }
    try {
      const { id } = await transport.send({ to, cc, ...(m.attachments ? { attachments: m.attachments } : {}), subject: msg.subject, html: msg.html, text: msg.text, idempotencyKey: m.dedupeKey });
      await finish('SENT', null, id);
      log('info', 'sent', { type: m.type, key: m.dedupeKey, to: to.length, cc: cc.length });
      return { result: 'sent', to, cc };
    } catch (err) {
      const message = (err instanceof Error ? err.message : 'unknown error').slice(0, 300);
      await finish('FAILED', message);
      log('error', 'send failed', { type: m.type, key: m.dedupeKey, error: message });
      return { result: 'failed', to, cc, error: message };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : 'unknown';
    log('error', 'could not record notification', { type: m.type, key: m.dedupeKey, error: message });
    return { result: 'failed', to, cc, error: message };
  }
}


export const emailConfigured = (env: NodeJS.ProcessEnv = process.env): boolean => getTransport(env) !== null;

/**
 * Mails a user the password the Admin set for them. Unlike the other notifications this is NOT written to
 * `notification_log` (that table keeps the whole message): the password lives only in this one request and the
 * mail itself. Never throws; the outcome is returned so the Admin can see whether it went out.
 */
export async function sendPasswordEmail(
  db: Database,
  m: { to: string; name: string; password: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ result: 'sent' | 'skipped' | 'failed'; note?: string }> {
  const transport = getTransport(env);
  if (!transport) return { result: 'skipped', note: 'E-mail is not configured on the server.' };
  const to = m.to.toLowerCase();
  if (UNDELIVERABLE.test(to)) return { result: 'skipped', note: 'That is a test / reserved address, so nothing was sent.' };
  if (!(await permitted(db, [to], env)).length) return { result: 'skipped', note: VENDOR_MAIL_OFF };
  const base = appBaseUrl(env);
  const text = `Hello ${m.name},\n\nThe administrator has set a password for your BHQ Vendor Portal account.\n\nPassword: ${m.password}\n${base ? `Sign in: ${base}/login\n` : ''}\nAfter you sign in you can keep this password or choose your own.`;
  const html = `<p>Hello ${escapeHtml(m.name)},</p><p>The administrator has set a password for your BHQ Vendor Portal account.</p><p>Password: <strong style="font-family:monospace">${escapeHtml(m.password)}</strong></p>${base ? `<p><a href="${escapeHtml(base)}/login">Sign in</a></p>` : ''}<p>After you sign in you can keep this password or choose your own.</p>`;
  try {
    await transport.send({ to: [to], subject: `${envPrefix(env)}Your BHQ Vendor Portal password`.slice(0, 200), html, text, idempotencyKey: `pwd-${randomUUID()}` });
    log('info', 'password e-mail sent', {});
    return { result: 'sent' };
  } catch (err) {
    const message = (err instanceof Error ? err.message : 'unknown error').slice(0, 300);
    log('error', 'password e-mail failed', { error: message });
    return { result: 'failed', note: message };
  }
}

/**
 * Mails the link for choosing a new password. Like the password mail it is NOT written to `notification_log`, because the
 * link itself is a secret. Throws when the provider refuses it (the caller records that).
 */
export async function sendPasswordResetLink(m: { to: string; name: string; link: string; minutes: number }, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const to = m.to.toLowerCase();
  const transport = getTransport(env);
  if (!transport || UNDELIVERABLE.test(to)) return;
  const msg = render(
    {
      dedupeKey: '',
      type: 'TEST',
      subject: 'Reset your BHQ Vendor Portal password',
      heading: 'Reset your password',
      facts: [['Account', to], ['Link works for', `${m.minutes} minutes, once`]],
      note: `Hello ${m.name}, press the button to choose a new password. If you did not ask for this, ignore this mail: your password stays as it is.`,
      href: m.link,
      hrefLabel: 'Choose a new password',
    },
    env,
  );
  await transport.send({ to: [to], ...msg, idempotencyKey: `reset-${randomUUID()}` });
}
