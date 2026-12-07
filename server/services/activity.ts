import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import { loadAccessibleVendorWorkbook } from '../authz/vendor-access.js';
import { pruneActivityLogs } from './audit-log.js';
import type { Database } from '../db/client.js';
import {
  masterWorkbooks,
  notificationLog,
  submissions,
  users,
  vendorAssignments,
  vendorWorkbooks,
  vendors,
  workbookReminderSettings,
  workbookSessions,
  workbookVisits,
} from '../db/schema/index.js';
import { notFound } from '../http/errors.js';
import { formatDuration, formatTime, notifyAdmin, retryNotifications, type Notification } from './notifications.js';

/**
 * Vendor activity tracking.
 *
 * Model: a VISIT is one continuous period with the workbook open in >=1 browser tab; a SESSION is
 * one tab. Tabs send a heartbeat every HEARTBEAT_SECONDS. Everything below uses SERVER time only.
 *
 *  - Active time ("working duration") is credited only from heartbeats that report recent user
 *    interaction, at most MAX_CREDIT_MS per heartbeat, and only past `countedUntil`, so two tabs
 *    open together never double count and a forgotten tab, sleeping laptop or wrong client clock
 *    cannot inflate it.
 *  - A reload or quick navigation (tab ends, then a new start within GRACE_MS) stays in the same
 *    visit: no spurious "closed"/"opened" e-mails.
 *  - A visit with no live tab is closed: at the last explicit close (CLOSED) or at the last
 *    heartbeat once STALE_MS has passed without one (TIMEOUT: browser killed, network lost, ...).
 *  - The workbook row is locked (FOR UPDATE) while a visit is changed, so concurrent tabs/cron
 *    runs are serialised. E-mails are sent after commit and guarded by the unique dedupe key.
 */
export const HEARTBEAT_SECONDS = 30;
export const STALE_MS = 100_000;
export const GRACE_MS = 20_000;
export const MAX_CREDIT_MS = 45_000;

const CLOSE_NOTIFY_ERR = 'activity notification failed';

interface WorkbookInfo {
  id: string;
  code: string;
  name: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  masterName: string;
}

async function workbookInfo(db: Database, id: string): Promise<WorkbookInfo | null> {
  const [r] = await db
    .select({ id: vendorWorkbooks.id, code: vendorWorkbooks.code, name: vendorWorkbooks.name, vendorId: vendorWorkbooks.vendorId, vendorName: vendors.name, vendorCode: vendors.code, masterName: masterWorkbooks.name })
    .from(vendorWorkbooks)
    .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
    .where(eq(vendorWorkbooks.id, id))
    .limit(1);
  return r ?? null;
}

const baseFacts = (w: WorkbookInfo): [string, string][] => [
  ['Vendor', `${w.vendorName} (${w.vendorCode})`],
  ['Workbook', `${w.name} (${w.code})`],
  ['Master workbook', w.masterName],
];

interface VisitRow {
  id: string;
  vendorWorkbookId: string;
  openedAt: Date;
  closedAt: Date | null;
  closeReason: string | null;
  activeMs: number;
}

const person = (name: string | null | undefined, email: string) => (name && name !== email ? `${name} <${email}>` : email);

function openedNotification(w: WorkbookInfo, v: VisitRow, who: string): Notification {
  return {
    dedupeKey: `visit-open:${v.id}`,
    type: 'WORKBOOK_OPENED',
    subject: `${w.vendorName} opened workbook ${w.code}`,
    heading: 'A vendor opened a workbook',
    facts: [...baseFacts(w), ['Opened by (vendor user)', who], ['Opened at', formatTime(v.openedAt)]],
    vendorWorkbookId: w.id,
    visitId: v.id,
  };
}

function closedNotification(w: WorkbookInfo, v: VisitRow, users: string[]): Notification {
  const closedAt = v.closedAt ?? v.openedAt;
  const timedOut = v.closeReason === 'TIMEOUT';
  return {
    dedupeKey: `visit-close:${v.id}`,
    type: 'WORKBOOK_CLOSED',
    subject: `${w.vendorName} closed workbook ${w.code} (${formatDuration(v.activeMs)} worked)`,
    heading: 'A vendor closed a workbook',
    facts: [
      ...baseFacts(w),
      [users.length > 1 ? 'Vendor users' : 'Vendor user', users.length ? users.join('; ') : 'unknown'],
      ['Opened at', formatTime(v.openedAt)],
      ['Closed at', `${formatTime(closedAt)}${timedOut ? ' - last activity seen' : ''}`],
      ['Time spent working', formatDuration(v.activeMs)],
      ['Window open (start to close)', formatDuration(closedAt.getTime() - v.openedAt.getTime())],
    ],
    note: timedOut
      ? 'No close signal was received (browser or computer closed, or the connection was lost), so the close time is the last moment this vendor was seen online. "Time spent working" counts only time with real keyboard/mouse activity.'
      : 'Time spent working counts only time with real keyboard/mouse activity; idle time with the page open is not included. Several open tabs are counted once.',
    vendorWorkbookId: w.id,
    visitId: v.id,
  };
}

type Tx = Database;

async function lockWorkbook(tx: Tx, id: string) {
  const [wb] = await tx.select().from(vendorWorkbooks).where(eq(vendorWorkbooks.id, id)).for('update').limit(1);
  return wb ?? null;
}

/** Decides whether an open visit has finished, given its tabs. Pure. */
export function decideClose(
  visit: { lastSeenAt: Date },
  sessions: { lastHeartbeatAt: Date; endedAt: Date | null }[],
  now: Date,
): { closedAt: Date; reason: 'CLOSED' | 'TIMEOUT' } | null {
  const t = now.getTime();
  if (!sessions.length) {
    return t - visit.lastSeenAt.getTime() >= STALE_MS ? { closedAt: visit.lastSeenAt, reason: 'TIMEOUT' } : null;
  }
  let latest: { at: Date; explicit: boolean } | null = null;
  for (const s of sessions) {
    const alive = s.endedAt === null && t - s.lastHeartbeatAt.getTime() < STALE_MS;
    if (alive) return null;
    const at = s.endedAt ?? s.lastHeartbeatAt;
    if (!latest || at.getTime() > latest.at.getTime()) latest = { at, explicit: s.endedAt !== null };
  }
  if (!latest || t - latest.at.getTime() < GRACE_MS) return null; // maybe just a reload
  return { closedAt: latest.at, reason: latest.explicit ? 'CLOSED' : 'TIMEOUT' };
}

/** Closes finished visits of one (locked) workbook; returns the visits it closed. */
async function sweepLocked(tx: Tx, vendorWorkbookId: string, now: Date): Promise<VisitRow[]> {
  const open = await tx.select().from(workbookVisits).where(and(eq(workbookVisits.vendorWorkbookId, vendorWorkbookId), isNull(workbookVisits.closedAt)));
  const closed: VisitRow[] = [];
  for (const v of open) {
    const sessions = await tx.select().from(workbookSessions).where(eq(workbookSessions.visitId, v.id));
    const d = decideClose(v, sessions, now);
    if (!d) continue;
    const [u] = await tx
      .update(workbookVisits)
      .set({ closedAt: d.closedAt, closeReason: d.reason })
      .where(and(eq(workbookVisits.id, v.id), isNull(workbookVisits.closedAt)))
      .returning();
    if (u) closed.push(u);
  }
  return closed;
}

async function notifyClosed(db: Database, visits: VisitRow[]): Promise<void> {
  for (const v of visits) {
    try {
      const w = await workbookInfo(db, v.vendorWorkbookId);
      if (!w) continue;
      const rows = await db
        .selectDistinct({ name: users.displayName, email: users.email })
        .from(workbookSessions)
        .innerJoin(users, eq(users.id, workbookSessions.userId))
        .where(eq(workbookSessions.visitId, v.id));
      await notifyAdmin(db, closedNotification(w, v, rows.map((r) => person(r.name, r.email))));
    } catch (err) {
      console.error(`[activity] ${CLOSE_NOTIFY_ERR}: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  }
}

/**
 * Closes every finished visit in the system (cheap indexed query) and sends their "closed" e-mails.
 * Called from the scheduled job and, opportunistically, from vendor/admin requests so close e-mails
 * are not held back waiting for the next scheduled run.
 */
export async function sweepFinishedVisits(db: Database, now: Date = new Date()): Promise<number> {
  const candidates = await db
    .selectDistinct({ id: workbookVisits.vendorWorkbookId })
    .from(workbookVisits)
    .where(and(isNull(workbookVisits.closedAt), lt(workbookVisits.lastSeenAt, new Date(now.getTime() - GRACE_MS))));
  let total = 0;
  for (const c of candidates) {
    const closed = await db.transaction(async (tx) => {
      if (!(await lockWorkbook(tx as unknown as Tx, c.id))) return [];
      return sweepLocked(tx as unknown as Tx, c.id, now);
    });
    total += closed.length;
    await notifyClosed(db, closed);
  }
  return total;
}

interface Joined {
  visit: VisitRow & { lastSeenAt: Date; countedUntil: Date };
  opened: boolean;
}

/** Attaches the tab to the workbook's open visit, creating the visit when none is open. Caller holds the lock. */
async function joinOrOpen(tx: Tx, wb: { id: string; vendorId: string }, user: SessionUser, clientId: string, now: Date): Promise<Joined> {
  let [visit] = await tx
    .select()
    .from(workbookVisits)
    .where(and(eq(workbookVisits.vendorWorkbookId, wb.id), isNull(workbookVisits.closedAt)))
    .orderBy(desc(workbookVisits.openedAt))
    .limit(1);
  let opened = false;
  if (!visit) {
    [visit] = await tx
      .insert(workbookVisits)
      .values({ vendorWorkbookId: wb.id, vendorId: wb.vendorId, openedBy: user.id, openedAt: now, lastSeenAt: now, countedUntil: now })
      .returning();
    opened = true;
  } else {
    // If nobody else is live (e.g. a reload), idle time before now must not be credited later.
    const others = await tx.select().from(workbookSessions).where(eq(workbookSessions.visitId, visit.id));
    const anyLive = others.some((s) => s.clientId !== clientId && s.endedAt === null && now.getTime() - s.lastHeartbeatAt.getTime() < STALE_MS);
    const [u] = await tx
      .update(workbookVisits)
      .set({ lastSeenAt: now, ...(anyLive ? {} : { countedUntil: now }) })
      .where(eq(workbookVisits.id, visit.id))
      .returning();
    visit = u!;
  }
  await tx
    .insert(workbookSessions)
    .values({ visitId: visit!.id, vendorWorkbookId: wb.id, clientId, userId: user.id, startedAt: now, lastHeartbeatAt: now })
    .onConflictDoUpdate({
      target: [workbookSessions.vendorWorkbookId, workbookSessions.clientId],
      set: { visitId: visit!.id, userId: user.id, startedAt: now, lastHeartbeatAt: now, endedAt: null },
    });
  return { visit: visit!, opened };
}

async function vendorTracked(db: Database, user: SessionUser, vendorWorkbookId: string) {
  // 404 for another vendor's workbook (same rule as every vendor endpoint). The Admin's own views are never tracked.
  const wb = await loadAccessibleVendorWorkbook(db, user, vendorWorkbookId);
  return user.role === 'ADMIN' ? null : wb;
}

export async function startActivity(db: Database, user: SessionUser, vendorWorkbookId: string, clientId: string, now: Date = new Date()) {
  const wb = await vendorTracked(db, user, vendorWorkbookId);
  if (!wb) return { tracked: false as const, heartbeatSeconds: HEARTBEAT_SECONDS };
  const { joined, closed } = await db.transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const locked = await lockWorkbook(t, wb.id);
    if (!locked) throw notFound();
    const closed = await sweepLocked(t, wb.id, now);
    return { joined: await joinOrOpen(t, locked, user, clientId, now), closed };
  });
  await notifyClosed(db, closed);
  if (joined.opened) {
    const w = await workbookInfo(db, wb.id);
    if (w) await notifyAdmin(db, openedNotification(w, joined.visit, person(user.displayName, user.email)));
  }
  void sweepFinishedVisits(db, now).catch((e) => console.error(`[activity] sweep failed: ${e instanceof Error ? e.message : 'unknown'}`));
  return { tracked: true as const, visitId: joined.visit.id, heartbeatSeconds: HEARTBEAT_SECONDS };
}

export async function heartbeat(db: Database, user: SessionUser, vendorWorkbookId: string, clientId: string, active: boolean, now: Date = new Date()) {
  const wb = await vendorTracked(db, user, vendorWorkbookId);
  if (!wb) return { tracked: false as const, heartbeatSeconds: HEARTBEAT_SECONDS };
  const out = await db.transaction(async (tx) => {
    const t = tx as unknown as Tx;
    const locked = await lockWorkbook(t, wb.id);
    if (!locked) throw notFound();
    // Sweep FIRST, using this tab's previous heartbeat: after a long sleep the old visit is closed
    // at its last heartbeat and this heartbeat starts a new one (no hours-long phantom visit).
    const closed = await sweepLocked(t, wb.id, now);
    const [session] = await t.select().from(workbookSessions).where(and(eq(workbookSessions.vendorWorkbookId, wb.id), eq(workbookSessions.clientId, clientId))).limit(1);
    const [visit] = session ? await t.select().from(workbookVisits).where(eq(workbookVisits.id, session.visitId)).limit(1) : [];
    if (!session || !visit || visit.closedAt) {
      return { closed, joined: await joinOrOpen(t, locked, user, clientId, now) };
    }
    const credit = active ? Math.min(Math.max(now.getTime() - visit.countedUntil.getTime(), 0), MAX_CREDIT_MS) : 0;
    const [u] = await t
      .update(workbookVisits)
      .set({
        lastSeenAt: now,
        activeMs: sql`${workbookVisits.activeMs} + ${credit}`,
        countedUntil: new Date(Math.max(visit.countedUntil.getTime(), now.getTime())),
      })
      .where(eq(workbookVisits.id, visit.id))
      .returning();
    await t.update(workbookSessions).set({ lastHeartbeatAt: now, endedAt: null }).where(eq(workbookSessions.id, session.id));
    return { closed, joined: { visit: u!, opened: false } as Joined };
  });
  await notifyClosed(db, out.closed);
  if (out.joined.opened) {
    const w = await workbookInfo(db, wb.id);
    if (w) await notifyAdmin(db, openedNotification(w, out.joined.visit, person(user.displayName, user.email)));
  }
  return { tracked: true as const, visitId: out.joined.visit.id, heartbeatSeconds: HEARTBEAT_SECONDS };
}

/** A tab closed (pagehide/unmount). The visit itself closes after GRACE_MS if no other tab is live. */
export async function endActivity(db: Database, user: SessionUser, vendorWorkbookId: string, clientId: string, now: Date = new Date()) {
  const wb = await vendorTracked(db, user, vendorWorkbookId);
  if (!wb) return { tracked: false as const };
  await db.transaction(async (tx) => {
    const t = tx as unknown as Tx;
    if (!(await lockWorkbook(t, wb.id))) throw notFound();
    await t
      .update(workbookSessions)
      .set({ endedAt: now, lastHeartbeatAt: now })
      .where(and(eq(workbookSessions.vendorWorkbookId, wb.id), eq(workbookSessions.clientId, clientId), isNull(workbookSessions.endedAt)));
    await t.update(workbookVisits).set({ lastSeenAt: now }).where(and(eq(workbookVisits.vendorWorkbookId, wb.id), isNull(workbookVisits.closedAt)));
  });
  void sweepFinishedVisits(db, now).catch((e) => console.error(`[activity] sweep failed: ${e instanceof Error ? e.message : 'unknown'}`));
  return { tracked: true as const };
}

/** E-mail the Admin that a vendor submitted (called after the submission transaction committed). */
export async function notifySubmitted(db: Database, vendorWorkbookId: string, roundNumber: number, submittedAt: Date, submittedBy: string) {
  try {
    const w = await workbookInfo(db, vendorWorkbookId);
    if (!w) return;
    await notifyAdmin(db, {
      dedupeKey: `submitted:${vendorWorkbookId}:${roundNumber}`,
      type: 'WORKBOOK_SUBMITTED',
      subject: `${w.vendorName} submitted workbook ${w.code}`,
      heading: 'A vendor submitted a workbook',
      facts: [...baseFacts(w), ['Submitted by (vendor user)', submittedBy], ['Submitted at', formatTime(submittedAt)], ['Submission round', String(roundNumber)], ['Status', 'SUBMITTED']],
      vendorWorkbookId,
    });
  } catch (err) {
    console.error(`[activity] submit notification failed: ${err instanceof Error ? err.message : 'unknown'}`);
  }
}

/* ------------------------------ reminders ------------------------------ */

const DAY_MS = 86_400_000;
const OPENABLE = ['NOT_STARTED', 'IN_PROGRESS', 'REOPENED'] as const;

/**
 * "Not opened for N days" reminders. The reference moment is the vendor's last visit, or when the
 * workbook was assigned if it was never opened. One e-mail per elapsed N-day period (key includes
 * the reference moment and the period number, so a vendor opening the workbook resets the clock
 * and a re-run of the job cannot repeat the e-mail).
 */
export async function runReminders(db: Database, now: Date = new Date()): Promise<{ checked: number; due: number; sent: number }> {
  const rows = await db
    .select({
      id: vendorWorkbooks.id,
      createdAt: vendorWorkbooks.createdAt,
      days: workbookReminderSettings.days,
      lastOpened: sql<Date | null>`(select max(${workbookVisits.openedAt}) from ${workbookVisits} where ${workbookVisits.vendorWorkbookId} = ${vendorWorkbooks.id})`.mapWith((v) => (v ? new Date(v as string) : null)),
    })
    .from(workbookReminderSettings)
    .innerJoin(vendorWorkbooks, eq(vendorWorkbooks.id, workbookReminderSettings.vendorWorkbookId))
    .innerJoin(vendorAssignments, eq(vendorAssignments.id, vendorWorkbooks.assignmentId))
    .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
    .where(and(eq(workbookReminderSettings.enabled, true), eq(vendorAssignments.status, 'ACTIVE'), eq(vendors.status, 'ACTIVE'), inArray(vendorWorkbooks.status, [...OPENABLE])));
  let due = 0;
  let sent = 0;
  for (const r of rows) {
    const ref = r.lastOpened ?? r.createdAt;
    const periods = Math.floor((now.getTime() - ref.getTime()) / (r.days * DAY_MS));
    if (periods < 1) continue;
    due++;
    const w = await workbookInfo(db, r.id);
    if (!w) continue;
    const idleDays = Math.floor((now.getTime() - ref.getTime()) / DAY_MS);
    const result = await notifyAdmin(db, {
      dedupeKey: `not-opened:${r.id}:${ref.getTime()}:${periods}`,
      type: 'WORKBOOK_NOT_OPENED',
      subject: `Reminder: ${w.vendorName} has not opened ${w.code} for ${idleDays} days`,
      heading: 'A vendor has not opened a workbook',
      facts: [
        ...baseFacts(w),
        ['Reminder threshold', `${r.days} day${r.days === 1 ? '' : 's'}`],
        [r.lastOpened ? 'Last opened' : 'Assigned', formatTime(ref)],
        ['Days since', String(idleDays)],
      ],
      note: r.lastOpened ? undefined : 'This workbook has never been opened by the vendor.',
      vendorWorkbookId: r.id,
    });
    if (result === 'sent') sent++;
  }
  return { checked: rows.length, due, sent };
}

/** One scheduled run: close finished visits, send due reminders, retry failed e-mails. */
export async function runScheduledJob(db: Database, now: Date = new Date()) {
  const closedVisits = await sweepFinishedVisits(db, now);
  const reminders = await runReminders(db, now);
  const retried = await retryNotifications(db, now);
  const pruned = await pruneActivityLogs(db);
  const result = { closedVisits, reminders, retried, pruned };
  console.info(`[cron] notifications job ${JSON.stringify(result)}`);
  return result;
}

/* ------------------------------ Admin views ------------------------------ */

export interface ActivityRow {
  vendorWorkbookId: string;
  code: string;
  name: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  masterWorkbookId: string;
  masterWorkbookName: string;
  status: string;
  openNow: boolean;
  lastOpenedAt: string | null;
  lastClosedAt: string | null;
  totalActiveSeconds: number;
  visitCount: number;
  lastSubmittedAt: string | null;
  submissionRound: number | null;
  reminder: { enabled: boolean; days: number } | null;
}

export async function listActivity(db: Database, filter: { vendorId?: string; masterWorkbookId?: string; departmentId?: string | null } = {}, now: Date = new Date()): Promise<ActivityRow[]> {
  await sweepFinishedVisits(db, now).catch(() => undefined);
  const conds = [];
  if (filter.vendorId) conds.push(eq(vendorWorkbooks.vendorId, filter.vendorId));
  if (filter.masterWorkbookId) conds.push(eq(vendorWorkbooks.masterWorkbookId, filter.masterWorkbookId));
  if (filter.departmentId) conds.push(eq(vendors.departmentId, filter.departmentId));
  const base = await db
    .select({
      id: vendorWorkbooks.id,
      code: vendorWorkbooks.code,
      name: vendorWorkbooks.name,
      status: vendorWorkbooks.status,
      vendorId: vendors.id,
      vendorName: vendors.name,
      vendorCode: vendors.code,
      masterId: masterWorkbooks.id,
      masterName: masterWorkbooks.name,
    })
    .from(vendorWorkbooks)
    .innerJoin(vendors, eq(vendors.id, vendorWorkbooks.vendorId))
    .innerJoin(masterWorkbooks, eq(masterWorkbooks.id, vendorWorkbooks.masterWorkbookId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(vendors.name, vendorWorkbooks.code);
  if (!base.length) return [];
  const ids = base.map((b) => b.id);
  const agg = await db
    .select({
      id: workbookVisits.vendorWorkbookId,
      visits: sql<number>`count(*)::int`,
      activeMs: sql<number>`coalesce(sum(${workbookVisits.activeMs}), 0)::float8`,
      lastOpened: sql<string | null>`max(${workbookVisits.openedAt})`,
      lastClosed: sql<string | null>`max(${workbookVisits.closedAt})`,
      openNow: sql<boolean>`bool_or(${workbookVisits.closedAt} is null)`,
    })
    .from(workbookVisits)
    .where(inArray(workbookVisits.vendorWorkbookId, ids))
    .groupBy(workbookVisits.vendorWorkbookId);
  const subs = await db
    .select({ id: submissions.vendorWorkbookId, at: sql<string | null>`max(${submissions.submittedAt})`, round: sql<number | null>`max(${submissions.roundNumber})` })
    .from(submissions)
    .where(inArray(submissions.vendorWorkbookId, ids))
    .groupBy(submissions.vendorWorkbookId);
  const settings = await db.select().from(workbookReminderSettings).where(inArray(workbookReminderSettings.vendorWorkbookId, ids));
  const aggBy = new Map(agg.map((a) => [a.id, a]));
  const subBy = new Map(subs.map((a) => [a.id, a]));
  const setBy = new Map(settings.map((a) => [a.vendorWorkbookId, a]));
  const iso = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString() : null);
  return base.map((b) => {
    const a = aggBy.get(b.id);
    const s = subBy.get(b.id);
    const set = setBy.get(b.id);
    return {
      vendorWorkbookId: b.id,
      code: b.code,
      name: b.name,
      vendorId: b.vendorId,
      vendorName: b.vendorName,
      vendorCode: b.vendorCode,
      masterWorkbookId: b.masterId,
      masterWorkbookName: b.masterName,
      status: b.status,
      openNow: a?.openNow ?? false,
      lastOpenedAt: iso(a?.lastOpened),
      lastClosedAt: iso(a?.lastClosed),
      totalActiveSeconds: Math.round((a?.activeMs ?? 0) / 1000),
      visitCount: a?.visits ?? 0,
      lastSubmittedAt: iso(s?.at),
      submissionRound: s?.round ?? null,
      reminder: set ? { enabled: set.enabled, days: set.days } : null,
    };
  });
}

export async function workbookHistory(db: Database, vendorWorkbookId: string, now: Date = new Date()) {
  const w = await workbookInfo(db, vendorWorkbookId);
  if (!w) throw notFound();
  await sweepFinishedVisits(db, now).catch(() => undefined);
  const visits = await db.select().from(workbookVisits).where(eq(workbookVisits.vendorWorkbookId, vendorWorkbookId)).orderBy(desc(workbookVisits.openedAt)).limit(100);
  const notifications = await db
    .select({ id: notificationLog.id, type: notificationLog.type, status: notificationLog.status, subject: notificationLog.subject, attempts: notificationLog.attempts, lastError: notificationLog.lastError, createdAt: notificationLog.createdAt, sentAt: notificationLog.sentAt })
    .from(notificationLog)
    .where(eq(notificationLog.vendorWorkbookId, vendorWorkbookId))
    .orderBy(desc(notificationLog.createdAt))
    .limit(50);
  const subs = await db.select({ round: submissions.roundNumber, status: submissions.status, at: submissions.submittedAt, by: users.displayName }).from(submissions).innerJoin(users, eq(users.id, submissions.submittedBy)).where(eq(submissions.vendorWorkbookId, vendorWorkbookId)).orderBy(desc(submissions.roundNumber));
  return {
    workbook: { id: w.id, code: w.code, name: w.name, vendorName: w.vendorName },
    visits: visits.map((v) => ({
      id: v.id,
      openedAt: v.openedAt.toISOString(),
      closedAt: v.closedAt?.toISOString() ?? null,
      closeReason: v.closeReason,
      lastSeenAt: v.lastSeenAt.toISOString(),
      activeSeconds: Math.round(v.activeMs / 1000),
      open: v.closedAt === null,
    })),
    submissions: subs.map((s) => ({ round: s.round, status: s.status, at: s.at.toISOString(), by: s.by })),
    notifications: notifications.map((n) => ({ ...n, createdAt: n.createdAt.toISOString(), sentAt: n.sentAt?.toISOString() ?? null })),
  };
}

export async function getReminder(db: Database, vendorWorkbookId: string) {
  const [s] = await db.select().from(workbookReminderSettings).where(eq(workbookReminderSettings.vendorWorkbookId, vendorWorkbookId)).limit(1);
  return s ? { enabled: s.enabled, days: s.days } : null;
}

export async function setReminder(db: Database, admin: SessionUser, vendorWorkbookId: string, input: { enabled: boolean; days: number }) {
  const [wb] = await db.select({ id: vendorWorkbooks.id }).from(vendorWorkbooks).where(eq(vendorWorkbooks.id, vendorWorkbookId)).limit(1);
  if (!wb) throw notFound();
  await db
    .insert(workbookReminderSettings)
    .values({ vendorWorkbookId, enabled: input.enabled, days: input.days, updatedBy: admin.id })
    .onConflictDoUpdate({ target: workbookReminderSettings.vendorWorkbookId, set: { enabled: input.enabled, days: input.days, updatedBy: admin.id, updatedAt: new Date() } });
  return { enabled: input.enabled, days: input.days };
}
