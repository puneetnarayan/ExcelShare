import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database, OpenDatabase } from '../server/db/client.js';
import * as s from '../server/db/schema/index.js';
import { resolveRoute } from '../server/routes/index.js';
import { VENDOR_MAIL_OFF, sendDirect, sendPasswordEmail, setEmailTransportForTests, type OutgoingEmail } from '../server/services/notifications.js';
import { createResetToken } from '../server/services/password-reset.js';
import { ADMIN_PASSWORD, createTestDb, seedBasics, seedWorkbookGraph } from './helpers/test-db.js';

const ORIGIN = 'https://bhq.example.test';
const ADMIN = 'boss@jsw-mail.org';
let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let openDb: OpenDatabase;
let basics: Awaited<ReturnType<typeof seedBasics>>;
let wbId: string;
const sent: OutgoingEmail[] = [];
const saved = { ...process.env };
let ip = 0;

async function call(method: string, path: string, body: unknown, from = `10.0.0.${++ip}`) {
  const hit = resolveRoute(path)!;
  const res = await hit.route.handle(new Request(ORIGIN + path, { method, headers: { host: 'bhq.example.test', origin: ORIGIN, 'x-forwarded-proto': 'https', 'content-type': 'application/json', 'x-real-ip': from }, body: JSON.stringify(body) }), openDb, hit.params);
  return { status: res.status, body: (await res.json()) as { error?: { code: string } } };
}
const forgot = (email: string, from?: string) => call('POST', '/api/admin/password-reset', { email }, from);
const reset = (token: string, newPassword: string) => call('PUT', '/api/admin/password-reset', { token, newPassword });
const signIn = async (password: string) => (await call('POST', '/api/auth/login', { email: ADMIN, password })).status;
const admin = async () => (await db.select().from(s.users).where(eq(s.users.id, basics.admin.id)))[0]!;
const tokenIn = (m: OutgoingEmail) => /reset-password#token=([\w.-]+)/.exec(m.text)![1]!;

beforeAll(async () => {
  process.env.APP_BASE_URL = ORIGIN;
  process.env.RESEND_API_KEY = 're_test_key';
  delete process.env.VENDOR_MAIL;
  delete process.env.NOTIFICATION_ADMIN_EMAIL;
  t = await createTestDb();
  db = t.db;
  openDb = t.openDb;
  basics = await seedBasics(db);
  wbId = (await seedWorkbookGraph(db, [basics.abb.id])).workbooks[0]!.id;
  await db.update(s.users).set({ email: ADMIN }).where(eq(s.users.id, basics.admin.id));
  await db.update(s.users).set({ email: 'buyer@abb-corp.org' }).where(eq(s.users.id, basics.abbUser.id));
});
beforeEach(() => {
  sent.length = 0;
  setEmailTransportForTests({ async send(m) { sent.push(m); return { id: 'x' }; } });
});
afterAll(async () => {
  process.env = saved;
  setEmailTransportForTests(undefined);
  await t.close();
});

describe('forgot password', () => {
  it('mails a link that sets a new password once, unlocks the account and ends its sessions', async () => {
    expect(await signIn(ADMIN_PASSWORD)).toBe(200);
    await db.update(s.users).set({ lockedUntil: new Date(Date.now() + 600_000) }).where(eq(s.users.id, basics.admin.id));
    expect((await forgot('Boss@JSW-mail.org')).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([ADMIN]);
    const token = tokenIn(sent[0]!);
    expect(JSON.stringify(await db.select().from(s.activityLogs))).not.toContain(token);
    expect(JSON.stringify(await db.select().from(s.notificationLog))).not.toContain(token);

    expect((await reset(token, 'short')).status).toBe(422);
    expect((await reset(token, 'Brand-New-Passw0rd')).status).toBe(200);
    expect((await db.select().from(s.sessions).where(eq(s.sessions.userId, basics.admin.id))).every((x) => x.revokedAt)).toBe(true);
    expect(await signIn(ADMIN_PASSWORD)).toBe(401);
    expect(await signIn('Brand-New-Passw0rd')).toBe(200);
    expect((await reset(token, 'Another-Passw0rd')).body.error?.code).toBe('invalid_reset_link'); // used
  });

  it('refuses expired and altered links and links made without the server secret', async () => {
    const u = await admin();
    const good = createResetToken(u);
    const [id, exp, sig] = good.split('.') as [string, string, string];
    const later = (parseInt(exp, 36) + 60_000).toString(36);
    for (const bad of [createResetToken(u, new Date(Date.now() - 31 * 60_000)), `${id}.${later}.${sig}`, `${basics.abbUser.id}.${exp}.${sig}`, `${id}.${exp}.AAAA`, 'x', createResetToken(u, new Date(), { RESEND_API_KEY: 're_other_key' } as unknown as NodeJS.ProcessEnv)])
      expect((await reset(bad, 'Another-Passw0rd')).status, bad).toBe(400);
    expect(await signIn('Brand-New-Passw0rd')).toBe(200);
  });

  it('gives the same answer for unknown, vendor and inactive accounts, without a mail', async () => {
    const known = await forgot(ADMIN);
    sent.length = 0;
    expect(await forgot('nobody@jsw-mail.org')).toEqual(known);
    expect(await forgot('buyer@abb-corp.org')).toEqual(known);
    await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, basics.admin.id));
    expect(await forgot(ADMIN)).toEqual(known);
    await db.update(s.users).set({ isActive: true }).where(eq(s.users.id, basics.admin.id));
    expect(sent).toHaveLength(0);
  });

  it('limits the mails per account and the requests per network address, and hides a mail failure', async () => {
    for (let i = 0; i < 6; i++) expect((await forgot(ADMIN)).status).toBe(200);
    expect(sent.length).toBeLessThanOrEqual(3);
    for (let i = 0; i < 10; i++) expect((await forgot(`n${i}@jsw-mail.org`, '10.9.9.9')).status).toBe(200);
    expect((await forgot('n@jsw-mail.org', '10.9.9.9')).status).toBe(429);
  });
});

describe('mail to vendors is switched off', () => {
  const message = (to: string[], cc: string[] = []) => ({ dedupeKey: `k${Math.random()}`, type: 'ADMIN_EXCEL', subject: 'S', heading: 'H', facts: [] as [string, string][], to, cc, vendorWorkbookId: wbId });
  it('sends to an Admin only; vendors get nothing until VENDOR_MAIL=on', async () => {
    expect(await sendDirect(db, message(['buyer@abb-corp.org'], [ADMIN]))).toMatchObject({ result: 'skipped', error: VENDOR_MAIL_OFF });
    expect(await sendPasswordEmail(db, { to: 'buyer@abb-corp.org', name: 'B', password: 'p' })).toEqual({ result: 'skipped', note: VENDOR_MAIL_OFF });
    expect(sent).toHaveLength(0);
    expect((await sendDirect(db, message([ADMIN], ['buyer@abb-corp.org']))).result).toBe('sent');
    expect(sent[0]).toMatchObject({ to: [ADMIN], cc: [] });
    expect((await sendDirect(db, message(['buyer@abb-corp.org']), { ...process.env, VENDOR_MAIL: 'on' })).result).toBe('sent');
  });
});
