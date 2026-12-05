import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '../shared/schemas/auth.js';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import {
  GRACE_MS,
  MAX_CREDIT_MS,
  STALE_MS,
  decideClose,
  endActivity,
  heartbeat,
  listActivity,
  notifySubmitted,
  runReminders,
  runScheduledJob,
  setReminder,
  startActivity,
  sweepFinishedVisits,
  workbookHistory,
} from '../server/services/activity.js';
import { resendTransport, retryNotifications, setEmailTransportForTests, type EmailTransport, type OutgoingEmail } from '../server/services/notifications.js';
import { ADMIN_PASSWORD, VENDOR_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let graph: Awaited<ReturnType<typeof seedWorkbookGraph>>;
let abbWb: { id: string };
let sieWb: { id: string };
let abbUser: SessionUser;
let sieUser: SessionUser;
let adminUser: SessionUser;
let adminCookie: string;
let abbCookie: string;

const sent: OutgoingEmail[] = [];
let failNext = 0;
const fake: EmailTransport = {
  async send(m) {
    if (failNext > 0) {
      failNext--;
      throw new Error('Resend responded 500 simulated outage');
    }
    sent.push(m);
    return { id: `msg_${sent.length}` };
  },
};

const T0 = new Date('2026-12-01T10:00:00.000Z');
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);
const ofType = (type: string) => sent.filter((m) => m.subject.includes(type));

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(path: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const method = init.method ?? 'GET';
  const headers = new Headers({ host: 'bhq.example.test', 'x-forwarded-proto': 'https', ...(init.headers ?? {}) });
  if (init.cookie) headers.set('cookie', init.cookie);
  if (method !== 'GET') headers.set('origin', ORIGIN);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const hit = resolveRoute(new URL(ORIGIN + path).pathname);
  if (!hit) throw new Error(`no route for ${path}`);
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), openDb, hit.params);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const res = await hit('/api/auth/login', { email, password });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}
async function hit(path: string, body: unknown) {
  const h = resolveRoute(path)!;
  return h.route.handle(new Request(ORIGIN + path, { method: 'POST', headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify(body) }), openDb, h.params);
}
const toUser = (u: any, vendor: any): SessionUser => ({ id: u.id, email: u.email, displayName: u.displayName, role: u.role, vendor: vendor ? { id: vendor.id, code: vendor.code, name: vendor.name } : null, mustChangePassword: false });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  graph = await seedWorkbookGraph(db, [basics.abb.id, basics.siemens.id]);
  abbWb = graph.workbooks[0]!;
  sieWb = graph.workbooks[1]!;
  abbUser = toUser(basics.abbUser, basics.abb);
  sieUser = toUser(basics.siemensUser, basics.siemens);
  adminUser = toUser(basics.admin, null);
  adminCookie = await login('admin@example.test', ADMIN_PASSWORD);
  abbCookie = await login('user@abb.example.test', VENDOR_PASSWORD);
});
afterAll(async () => {
  setEmailTransportForTests(undefined);
  await t.close();
});
beforeEach(() => {
  sent.length = 0;
  failNext = 0;
  process.env.NOTIFICATION_ADMIN_EMAIL = 'puneet.admin@gmail.com';
  setEmailTransportForTests(fake);
});
afterEach(() => {
  delete process.env.NOTIFICATION_ADMIN_EMAIL;
});
async function reset() {
  await db.delete(s.notificationLog);
  await db.delete(s.workbookSessions);
  await db.delete(s.workbookVisits);
  await db.delete(s.workbookReminderSettings);
}

describe('Phase 9 - visits, heartbeats and duration', () => {
  it('decideClose: live tab, reload grace, explicit close, timeout', () => {
    const seen = at(0);
    expect(decideClose({ lastSeenAt: seen }, [{ lastHeartbeatAt: at(0), endedAt: null }], at(60))).toBeNull(); // live
    expect(decideClose({ lastSeenAt: seen }, [{ lastHeartbeatAt: at(10), endedAt: at(10) }], at(10 + GRACE_MS / 1000 - 1))).toBeNull(); // maybe reload
    expect(decideClose({ lastSeenAt: seen }, [{ lastHeartbeatAt: at(10), endedAt: at(10) }], at(10 + GRACE_MS / 1000))).toEqual({ closedAt: at(10), reason: 'CLOSED' });
    expect(decideClose({ lastSeenAt: seen }, [{ lastHeartbeatAt: at(10), endedAt: null }], at(10 + STALE_MS / 1000 - 1))).toBeNull();
    expect(decideClose({ lastSeenAt: seen }, [{ lastHeartbeatAt: at(10), endedAt: null }], at(10 + STALE_MS / 1000))).toEqual({ closedAt: at(10), reason: 'TIMEOUT' });
    // One tab closed, one still live -> still open
    expect(decideClose({ lastSeenAt: seen }, [{ lastHeartbeatAt: at(5), endedAt: at(5) }, { lastHeartbeatAt: at(50), endedAt: null }], at(60))).toBeNull();
  });

  it('open e-mail once per visit (two tabs), duration counts overlapping tabs once, close e-mail once', async () => {
    await reset();
    await startActivity(db, abbUser, abbWb.id, 'tabAAAAAAAA', at(0));
    await startActivity(db, abbUser, abbWb.id, 'tabBBBBBBBB', at(5)); // second tab: same visit, no second e-mail
    expect(ofType('opened')).toHaveLength(1);
    expect(sent[0]!.to).toEqual(['puneet.admin@gmail.com']);
    expect(sent[0]!.text).toContain('Opened by (vendor user): ABB User <user@abb.example.test>');

    // Both tabs report activity every 30s for 5 minutes. Real working time = 300s, not 600s.
    for (let sec = 30; sec <= 300; sec += 30) {
      await heartbeat(db, abbUser, abbWb.id, 'tabAAAAAAAA', true, at(sec));
      await heartbeat(db, abbUser, abbWb.id, 'tabBBBBBBBB', true, at(sec + 1));
    }
    const [v] = await db.select().from(s.workbookVisits);
    expect(v!.activeMs).toBeGreaterThanOrEqual(295_000);
    expect(v!.activeMs).toBeLessThanOrEqual(305_000);
    expect(await db.select().from(s.workbookVisits)).toHaveLength(1);

    await endActivity(db, abbUser, abbWb.id, 'tabAAAAAAAA', at(310));
    await sweepFinishedVisits(db, at(400)); // tab B is still live (heartbeat 301s) -> but stale after 100s
    // B's last heartbeat at 301s: at 400s it is 99s old -> still "alive" (<100s) -> not closed yet
    expect(ofType('closed')).toHaveLength(0);
    await endActivity(db, abbUser, abbWb.id, 'tabBBBBBBBB', at(320));
    await sweepFinishedVisits(db, at(320 + GRACE_MS / 1000 - 1));
    expect(ofType('closed')).toHaveLength(0); // grace: could be a reload
    await sweepFinishedVisits(db, at(345));
    await sweepFinishedVisits(db, at(900)); // repeated sweeps never repeat the e-mail
    const closed = ofType('closed');
    expect(closed).toHaveLength(1);
    expect(closed[0]!.text).toContain('Vendor user: ABB User <user@abb.example.test>');
    expect(closed[0]!.text).toContain('Time spent working');
    expect(closed[0]!.text).toMatch(/Time spent working: 5m 0\ds/);
    const [done] = await db.select().from(s.workbookVisits);
    expect(done!.closeReason).toBe('CLOSED');
    expect(done!.closedAt!.getTime()).toBe(at(320).getTime());
  });

  it('a reload (tab ends then starts again within the grace period) stays one visit with no extra e-mails', async () => {
    await reset();
    await startActivity(db, abbUser, abbWb.id, 'reloadTab01', at(0));
    await heartbeat(db, abbUser, abbWb.id, 'reloadTab01', true, at(30));
    await endActivity(db, abbUser, abbWb.id, 'reloadTab01', at(40));
    await startActivity(db, abbUser, abbWb.id, 'reloadTab01', at(43));
    await heartbeat(db, abbUser, abbWb.id, 'reloadTab01', true, at(73));
    expect(await db.select().from(s.workbookVisits)).toHaveLength(1);
    expect(ofType('opened')).toHaveLength(1);
    expect(ofType('closed')).toHaveLength(0);
    const [v] = await db.select().from(s.workbookVisits);
    // 30s credited at t=30, 30s at t=73 (counted from the 43s restart): the 3s reload gap is not counted
    expect(v!.activeMs).toBeLessThanOrEqual(60_000);
  });

  it('browser killed / network lost: closes at the LAST heartbeat with a TIMEOUT note, once', async () => {
    await reset();
    await startActivity(db, abbUser, abbWb.id, 'killedTab01', at(0));
    await heartbeat(db, abbUser, abbWb.id, 'killedTab01', true, at(30));
    await heartbeat(db, abbUser, abbWb.id, 'killedTab01', true, at(60));
    await sweepFinishedVisits(db, at(60 + STALE_MS / 1000 - 1));
    expect(ofType('closed')).toHaveLength(0);
    await runScheduledJob(db, at(60 + STALE_MS / 1000 + 5));
    await runScheduledJob(db, at(5000));
    const closed = ofType('closed');
    expect(closed).toHaveLength(1);
    expect(closed[0]!.text).toContain('last activity seen');
    const [v] = await db.select().from(s.workbookVisits);
    expect(v!.closeReason).toBe('TIMEOUT');
    expect(v!.closedAt!.getTime()).toBe(at(60).getTime()); // not the time the sweeper noticed
    expect(v!.activeMs).toBe(60_000);
  });

  it('laptop sleep: a heartbeat after a long gap closes the old visit at its last heartbeat and starts a new one; the gap is not counted', async () => {
    await reset();
    await startActivity(db, abbUser, abbWb.id, 'sleepyTab001', at(0));
    await heartbeat(db, abbUser, abbWb.id, 'sleepyTab001', true, at(30));
    await heartbeat(db, abbUser, abbWb.id, 'sleepyTab001', true, at(30 + 3 * 3600)); // wakes 3 hours later
    const visits = await db.select().from(s.workbookVisits).orderBy(s.workbookVisits.openedAt);
    expect(visits).toHaveLength(2);
    expect(visits[0]!.closeReason).toBe('TIMEOUT');
    expect(visits[0]!.closedAt!.getTime()).toBe(at(30).getTime());
    expect(visits[0]!.activeMs).toBe(30_000);
    expect(visits[1]!.activeMs).toBe(0);
    expect(ofType('opened')).toHaveLength(2);
    expect(ofType('closed')).toHaveLength(1);
  });

  it('idle heartbeats (no keyboard/mouse activity) add no working time; credit per heartbeat is capped', async () => {
    await reset();
    await startActivity(db, abbUser, abbWb.id, 'idleTab0001', at(0));
    await heartbeat(db, abbUser, abbWb.id, 'idleTab0001', false, at(30));
    await heartbeat(db, abbUser, abbWb.id, 'idleTab0001', false, at(60));
    let [v] = await db.select().from(s.workbookVisits);
    expect(v!.activeMs).toBe(0);
    await heartbeat(db, abbUser, abbWb.id, 'idleTab0001', true, at(90)); // 30s since last heartbeat
    [v] = await db.select().from(s.workbookVisits);
    expect(v!.activeMs).toBe(30_000);
    await heartbeat(db, abbUser, abbWb.id, 'idleTab0001', true, at(90 + 90)); // 90s gap -> capped
    [v] = await db.select().from(s.workbookVisits);
    expect(v!.activeMs).toBe(30_000 + MAX_CREDIT_MS);
  });

  it('concurrent starts from several tabs create exactly one visit and one e-mail', async () => {
    await reset();
    await Promise.all(['concTab0001', 'concTab0002', 'concTab0003', 'concTab0004'].map((c) => startActivity(db, abbUser, abbWb.id, c, at(0))));
    expect(await db.select().from(s.workbookVisits)).toHaveLength(1);
    expect(ofType('opened')).toHaveLength(1);
  });

  it('vendors are isolated; the Admin is never tracked; sessions cannot cross workbooks', async () => {
    await reset();
    await expect(startActivity(db, sieUser, abbWb.id, 'evilTab0001', at(0))).rejects.toMatchObject({ status: 404 });
    expect(await startActivity(db, adminUser, abbWb.id, 'adminTab001', at(0))).toMatchObject({ tracked: false });
    expect(await db.select().from(s.workbookVisits)).toHaveLength(0);
    await startActivity(db, sieUser, sieWb.id, 'sieTab00001', at(0));
    const visits = await db.select().from(s.workbookVisits);
    expect(visits).toHaveLength(1);
    expect(visits[0]!.vendorWorkbookId).toBe(sieWb.id);
  });
});

describe('Phase 9 - e-mail delivery, errors and dedupe', () => {
  it('submission e-mail is sent once, even if notified twice', async () => {
    await reset();
    await notifySubmitted(db, abbWb.id, 1, at(0), 'ABB User');
    await notifySubmitted(db, abbWb.id, 1, at(1), 'ABB User');
    expect(ofType('submitted')).toHaveLength(1);
    expect(sent[0]!.text).toContain('Submission round: 1');
    await notifySubmitted(db, abbWb.id, 2, at(2), 'ABB User'); // a later round is a new event
    expect(ofType('submitted')).toHaveLength(2);
  });

  it('a send failure never breaks the vendor request, is logged FAILED, and is retried once', async () => {
    await reset();
    failNext = 1;
    const r = await startActivity(db, abbUser, abbWb.id, 'failTab0001', at(0)); // does not throw
    expect(r.tracked).toBe(true);
    let [row] = await db.select().from(s.notificationLog);
    expect(row!.status).toBe('FAILED');
    expect(row!.lastError).toContain('simulated outage');
    expect(sent).toHaveLength(0);
    const retry = await retryNotifications(db, new Date());
    expect(retry).toEqual({ attempted: 1, sent: 1 });
    [row] = await db.select().from(s.notificationLog);
    expect(row!.status).toBe('SENT');
    expect(row!.attempts).toBe(2);
    expect((await retryNotifications(db, new Date())).attempted).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('without a Resend key the notification is SKIPPED (logged), not an error', async () => {
    await reset();
    setEmailTransportForTests(null);
    await startActivity(db, abbUser, abbWb.id, 'nokeyTab001', at(0));
    const [row] = await db.select().from(s.notificationLog);
    expect(row!.status).toBe('SKIPPED');
    expect(row!.lastError).toContain('RESEND_API_KEY');
  });

  it('never e-mails .test addresses (test records) and only ever the Admin', async () => {
    await reset();
    delete process.env.NOTIFICATION_ADMIN_EMAIL; // seeded Admin is admin@example.test
    await startActivity(db, abbUser, abbWb.id, 'testAddr001', at(0));
    expect(sent).toHaveLength(0);
    expect((await db.select().from(s.notificationLog))[0]!.status).toBe('SKIPPED');
    await reset();
    process.env.NOTIFICATION_ADMIN_EMAIL = 'puneet.admin@gmail.com';
    await startActivity(db, abbUser, abbWb.id, 'adminOnly001', at(0));
    expect(sent.flatMap((m) => m.to)).toEqual(['puneet.admin@gmail.com']); // never the vendor's address
  });

  it('escapes vendor-controlled text in the HTML body', async () => {
    await reset();
    await db.update(s.vendors).set({ name: '<img src=x onerror=alert(1)>' }).where(eq(s.vendors.id, basics.abb.id));
    await startActivity(db, abbUser, abbWb.id, 'xssTab00001', at(0));
    await db.update(s.vendors).set({ name: 'ABB' }).where(eq(s.vendors.id, basics.abb.id));
    expect(sent[0]!.html).not.toContain('<img');
    expect(sent[0]!.html).toContain('&lt;img');
  });

  it('Resend transport: correct request, key only in the Authorization header, never in errors', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = resendTransport('re_test_SECRET', (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'abc' }), { status: 200 });
    }) as unknown as typeof fetch);
    expect(await ok.send({ to: ['a@b.co'], subject: 'S', html: '<p>h</p>', text: 'h', idempotencyKey: 'k1' })).toEqual({ id: 'abc' });
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer re_test_SECRET');
    expect(headers['Idempotency-Key']).toBe('k1');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.from).toContain('onboarding@resend.dev');
    expect(body.to).toEqual(['a@b.co']);
    expect(String(calls[0]!.init.body)).not.toContain('SECRET');
    const bad = resendTransport('re_test_SECRET', (async () => new Response(JSON.stringify({ name: 'validation_error', message: 'Invalid `to` field' }), { status: 422 })) as unknown as typeof fetch);
    const err = await bad.send({ to: ['x'], subject: 'S', html: '', text: '', idempotencyKey: 'k2' }).catch((e: Error) => e);
    expect((err as Error).message).toContain('422');
    expect((err as Error).message).not.toContain('SECRET');
  });
});

describe('Phase 9 - "not opened for N days" reminders', () => {
  it('uses per-workbook settings, fires once per N-day period, resets when opened, stops when submitted/disabled/revoked', async () => {
    await reset();
    await setReminder(db, adminUser, abbWb.id, { enabled: true, days: 3 });
    await setReminder(db, adminUser, sieWb.id, { enabled: true, days: 10 });
    const created = (await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, abbWb.id)))[0]!.createdAt;
    const day = (n: number) => new Date(created.getTime() + n * 86_400_000);

    expect((await runReminders(db, day(2))).sent).toBe(0);
    expect((await runReminders(db, day(3))).sent).toBe(1); // ABB only (Siemens set to 10 days)
    expect(sent[0]!.subject).toContain('has not opened');
    expect((await runReminders(db, day(3.5))).sent).toBe(0); // no duplicate for the same period
    expect((await runReminders(db, day(4))).sent).toBe(0);
    expect((await runReminders(db, day(6))).sent).toBe(1); // next 3-day period
    expect((await runReminders(db, day(10.01))).sent).toBe(2); // ABB's 3rd period + Siemens' first (10-day setting)
  });

  it('opening the workbook restarts the clock; submitted / disabled / revoked workbooks get no reminders', async () => {
    await reset();
    await setReminder(db, adminUser, abbWb.id, { enabled: true, days: 2 });
    const created = (await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, abbWb.id)))[0]!.createdAt;
    const day = (n: number) => new Date(created.getTime() + n * 86_400_000);
    await startActivity(db, abbUser, abbWb.id, 'remindTab01', day(1.9));
    await endActivity(db, abbUser, abbWb.id, 'remindTab01', day(1.9));
    sent.length = 0;
    expect((await runReminders(db, day(3))).sent).toBe(0); // opened 1.1 days ago
    expect((await runReminders(db, day(4))).sent).toBe(1); // 2.1 days after the last visit
    sent.length = 0;

    await setReminder(db, adminUser, abbWb.id, { enabled: false, days: 2 });
    expect((await runReminders(db, day(40))).sent).toBe(0);
    await setReminder(db, adminUser, abbWb.id, { enabled: true, days: 2 });
    await db.update(s.vendorWorkbooks).set({ status: 'SUBMITTED' }).where(eq(s.vendorWorkbooks.id, abbWb.id));
    expect((await runReminders(db, day(40))).sent).toBe(0);
    await db.update(s.vendorWorkbooks).set({ status: 'IN_PROGRESS' }).where(eq(s.vendorWorkbooks.id, abbWb.id));
    await db.update(s.vendorAssignments).set({ status: 'REVOKED' }).where(eq(s.vendorAssignments.id, (await db.select().from(s.vendorWorkbooks).where(eq(s.vendorWorkbooks.id, abbWb.id)))[0]!.assignmentId));
    expect((await runReminders(db, day(40))).sent).toBe(0);
    await db.update(s.vendorAssignments).set({ status: 'ACTIVE' }).where(eq(s.vendorAssignments.status, 'REVOKED'));
    await db.update(s.vendorWorkbooks).set({ status: 'NOT_STARTED' }).where(eq(s.vendorWorkbooks.id, abbWb.id));
  });

  it('the scheduled job (cron) runs everything and is idempotent', async () => {
    await reset();
    await setReminder(db, adminUser, sieWb.id, { enabled: true, days: 1 });
    const later = new Date(Date.now() + 5 * 86_400_000);
    const first = await runScheduledJob(db, later);
    expect(first.reminders.sent).toBe(1);
    const second = await runScheduledJob(db, later);
    expect(second.reminders.sent).toBe(0);
    expect(ofType('has not opened')).toHaveLength(1);
  });
});

describe('Phase 9 - HTTP API', () => {
  it('vendor tracking endpoints work through the real routes and validate input', async () => {
    await reset();
    const start = await call(`/api/vendor/workbooks/${abbWb.id}/activity/start`, { method: 'POST', cookie: abbCookie, body: { clientId: 'httpTab00001' } });
    expect(start.status).toBe(200);
    expect(start.body.tracked).toBe(true);
    expect(start.body.heartbeatSeconds).toBe(30);
    expect((await call(`/api/vendor/workbooks/${abbWb.id}/activity/heartbeat`, { method: 'POST', cookie: abbCookie, body: { clientId: 'httpTab00001', active: true } })).status).toBe(200);
    expect((await call(`/api/vendor/workbooks/${abbWb.id}/activity/heartbeat`, { method: 'POST', cookie: abbCookie, body: { clientId: 'bad id!', active: true } })).status).toBe(422);
    expect((await call(`/api/vendor/workbooks/${abbWb.id}/activity/start`, { method: 'POST', body: { clientId: 'httpTab00001' } })).status).toBe(401);
    expect((await call(`/api/vendor/workbooks/${sieWb.id}/activity/start`, { method: 'POST', cookie: abbCookie, body: { clientId: 'httpTab00002' } })).status).toBe(404);
    expect((await call(`/api/vendor/workbooks/${abbWb.id}/activity/end`, { method: 'POST', cookie: abbCookie, body: { clientId: 'httpTab00001' } })).status).toBe(200);
  });

  it('Admin sees last opened/closed, total duration and submission status; vendors cannot', async () => {
    await reset();
    await startActivity(db, abbUser, abbWb.id, 'adminView001', at(0));
    await heartbeat(db, abbUser, abbWb.id, 'adminView001', true, at(30));
    await endActivity(db, abbUser, abbWb.id, 'adminView001', at(35));
    await sweepFinishedVisits(db, at(100));
    const list = await call('/api/admin/activity', { cookie: adminCookie });
    expect(list.status).toBe(200);
    const row = list.body.items.find((i: any) => i.vendorWorkbookId === abbWb.id);
    expect(row.lastOpenedAt).toBe(at(0).toISOString());
    expect(row.lastClosedAt).toBe(at(35).toISOString());
    expect(row.totalActiveSeconds).toBe(30);
    expect(row.visitCount).toBe(1);
    expect(row.openNow).toBe(false);
    expect(row.status).toBeTruthy();
    expect(row.vendorName).toBe('ABB');
    const untouched = list.body.items.find((i: any) => i.vendorWorkbookId === sieWb.id);
    expect(untouched.lastOpenedAt).toBeNull();
    expect((await call(`/api/admin/activity?vendorId=${basics.siemens.id}`, { cookie: adminCookie })).body.items).toHaveLength(1);
    const hist = await call(`/api/admin/vendor-workbooks/${abbWb.id}/activity`, { cookie: adminCookie });
    expect(hist.body.visits).toHaveLength(1);
    expect(hist.body.visits[0].closeReason).toBe('CLOSED');
    expect(hist.body.notifications.map((n: any) => n.type).sort()).toEqual(['WORKBOOK_CLOSED', 'WORKBOOK_OPENED']);
    expect((await call('/api/admin/activity', { cookie: abbCookie })).status).toBe(403);
    expect((await call(`/api/admin/vendor-workbooks/${abbWb.id}/reminder`, { method: 'PUT', cookie: abbCookie, body: { enabled: true, days: 3 } })).status).toBe(403);
  });

  it('reminder settings: per vendor + workbook, validated, audited by updatedBy', async () => {
    const put = (id: string, body: unknown) => call(`/api/admin/vendor-workbooks/${id}/reminder`, { method: 'PUT', cookie: adminCookie, body });
    expect((await put(abbWb.id, { enabled: true, days: 0 })).status).toBe(422);
    expect((await put(abbWb.id, { enabled: true, days: 366 })).status).toBe(422);
    expect((await put(abbWb.id, { enabled: true, days: 2.5 })).status).toBe(422);
    expect((await put(abbWb.id, { enabled: true, days: 7 })).body.reminder).toEqual({ enabled: true, days: 7 });
    expect((await put(sieWb.id, { enabled: false, days: 14 })).body.reminder).toEqual({ enabled: false, days: 14 });
    expect((await call(`/api/admin/vendor-workbooks/${abbWb.id}/reminder`, { cookie: adminCookie })).body.reminder).toEqual({ enabled: true, days: 7 });
    expect((await put('00000000-0000-4000-8000-000000000000', { enabled: true, days: 3 })).status).toBe(404);
    const rows = await listActivity(db);
    expect(rows.find((r) => r.vendorWorkbookId === abbWb.id)!.reminder).toEqual({ enabled: true, days: 7 });
    expect(rows.find((r) => r.vendorWorkbookId === sieWb.id)!.reminder).toEqual({ enabled: false, days: 14 });
  });

  it('test-email endpoint reports success or the provider error (Admin only)', async () => {
    await reset();
    const ok = await call('/api/admin/notifications/test', { method: 'POST', cookie: adminCookie });
    expect(ok.body.result).toBe('sent');
    failNext = 1;
    const bad = await call('/api/admin/notifications/test', { method: 'POST', cookie: adminCookie });
    expect(bad.body.result).toBe('failed');
    expect(bad.body.error).toContain('simulated outage');
    expect((await call('/api/admin/notifications/test', { method: 'POST', cookie: abbCookie })).status).toBe(403);
  });

  it('cron endpoint needs the CRON_SECRET bearer token', async () => {
    const prev = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    expect((await call('/api/admin/cron/notifications')).status).toBe(503);
    process.env.CRON_SECRET = 'a-long-random-cron-secret-1234';
    expect((await call('/api/admin/cron/notifications')).status).toBe(401);
    expect((await call('/api/admin/cron/notifications', { headers: { authorization: 'Bearer wrong-wrong-wrong-wrong' } })).status).toBe(401);
    expect((await call('/api/admin/cron/notifications', { cookie: adminCookie })).status).toBe(401); // a session is not enough
    const ok = await call('/api/admin/cron/notifications', { headers: { authorization: 'Bearer a-long-random-cron-secret-1234' } });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  });

  it('history endpoint lists submissions for the workbook', async () => {
    const h = await workbookHistory(db, abbWb.id);
    expect(h.workbook.id).toBe(abbWb.id);
    expect(Array.isArray(h.submissions)).toBe(true);
  });
});
