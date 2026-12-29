import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { count } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDemoMode } from '../shared/demo-mode.js';
import * as s from '../server/db/schema/index.js';
import type { Database, OpenDatabase } from '../server/db/client.js';
import { routes } from '../server/routes/index.js';
import { createTestDb, seedBasics } from './helpers/test-db.js';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const read = (p: string) => readFileSync(p, 'utf8');

const LIVE_API_IMPORTERS = /^src\/(live\/.*|lib\/(admin-api|use-load)\.ts)$/;

describe('demo availability rule (fails closed)', () => {
  const enabled = (i: Parameters<typeof resolveDemoMode>[0]) => resolveDemoMode(i).enabled;

  it('is NEVER enabled in Production, whatever else is set', () => {
    expect(enabled({ vercelEnv: 'production' })).toBe(false);
    expect(enabled({ vercelEnv: 'production', onVercel: true, explicitFlag: 'true' })).toBe(false);
    expect(enabled({ vercelEnv: 'production', isDevServer: true, explicitFlag: 'true' })).toBe(false);
    expect(enabled({ vercelEnv: ' PRODUCTION ', explicitFlag: 'true' })).toBe(false);
  });

  it('is enabled for Vercel preview/development and the local dev server', () => {
    expect(enabled({ vercelEnv: 'preview', onVercel: true })).toBe(true);
    expect(enabled({ vercelEnv: 'development', onVercel: true })).toBe(true);
    expect(enabled({ isDevServer: true })).toBe(true);
  });

  it('can be switched off explicitly, even in preview or dev', () => {
    expect(enabled({ vercelEnv: 'preview', explicitFlag: 'false' })).toBe(false);
    expect(enabled({ isDevServer: true, explicitFlag: 'false' })).toBe(false);
  });

  it('is off by default and for anything unrecognised (fail closed)', () => {
    expect(enabled({})).toBe(false);
    expect(enabled({ vercelEnv: 'staging', onVercel: true })).toBe(false);
    expect(enabled({ vercelEnv: '', onVercel: true })).toBe(false); // Vercel build, env unknown
    expect(enabled({ onVercel: true, explicitFlag: 'true' })).toBe(false); // cannot opt a Vercel build in blindly
    expect(enabled({ explicitFlag: 'yes' })).toBe(false);
    expect(enabled({ explicitFlag: 'true' })).toBe(true); // explicit opt-in, non-Vercel only
  });
});

describe('the server knows nothing about demo mode', () => {
  it('has no demo code or flag anywhere in api/, server/ or drizzle/', () => {
    const files = [...walk('api'), ...walk('server'), ...walk('drizzle')].filter((f) => /\.(ts|sql|json)$/.test(f));
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) expect(read(f), f).not.toMatch(/demo/i);
  });
});

describe('demo signals grant no access to protected APIs or data', () => {
  const ORIGIN = 'https://preview.example.test';
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let db: Database;
  let openDb: OpenDatabase;
  beforeAll(async () => {
    t = await createTestDb();
    db = t.db;
    openDb = t.openDb;
    await seedBasics(db);
  });
  afterAll(() => t.close());

  const tryCall = async (path: string, method: string, extra: Record<string, string>, body?: unknown) => {
    const headers = new Headers({ host: 'preview.example.test', 'x-forwarded-proto': 'https', origin: ORIGIN, ...extra });
    if (body !== undefined) headers.set('content-type', 'application/json');
    return routes[path.split('?')[0]!]!.handle(
      new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      openDb,
    );
  };

  const demoSignals: Record<string, string>[] = [
    { 'x-demo-mode': 'true' },
    { cookie: 'demo=1; __Host-bhq_session=demo; bhq_session=demo' },
    { authorization: 'Bearer demo' },
    { 'x-vercel-env': 'preview', 'x-user-role': 'ADMIN' },
  ];

  it('rejects protected reads with 401 however demo is signalled', async () => {
    for (const signal of demoSignals) {
      for (const path of ['/api/vendors', '/api/vendors?demo=1', '/api/auth/me']) {
        const res = await tryCall(path, 'GET', signal);
        expect(res.status, `${path} ${JSON.stringify(signal)}`).toBe(401);
      }
    }
  });

  it('rejects protected writes and creates no real records', async () => {
    const vendorsBefore = (await db.select({ n: count() }).from(s.vendors))[0]!.n;
    const usersBefore = (await db.select({ n: count() }).from(s.users))[0]!.n;
    const logsBefore = (await db.select({ n: count() }).from(s.activityLogs).where(undefined))[0]!.n;

    for (const signal of demoSignals) {
      const res = await tryCall('/api/vendors', 'POST', signal, { code: 'DEMOCO', name: 'Demo Company' });
      expect(res.status).toBe(401);
    }

    expect((await db.select({ n: count() }).from(s.vendors))[0]!.n).toBe(vendorsBefore);
    expect((await db.select({ n: count() }).from(s.users))[0]!.n).toBe(usersBefore);
    // Rejected requests also write nothing to the audit log.
    expect((await db.select({ n: count() }).from(s.activityLogs))[0]!.n).toBe(logsBefore);
  });

  it('gives a vendor-role demo claim no admin permissions even with a header', async () => {
    const res = await tryCall('/api/vendors', 'GET', { 'x-demo-mode': 'true', 'x-user-role': 'ADMIN' });
    expect(res.status).toBe(401);
  });
});

describe('demo frontend code cannot reach the network, storage or auth', () => {
  const demoFiles = walk('src/demo');
  const sharedPages = [
    'AdminDashboard', 'CategoriesPage', 'MasterWorkbooksPage', 'NotFoundPage', 'VendorDashboard', 'VendorsPage', 'WorkbookEditorPage',
  ].map((n) => `src/pages/${n}.tsx`);
  const reachable = [...demoFiles, ...sharedPages, ...walk('src/components'), 'src/sample-data/index.ts', 'src/lib/view-mode.tsx'];

  it('contains no fetch/XHR/WebSocket/beacon/storage/cookie access', () => {
    for (const f of reachable) {
      expect(read(f), f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|new WebSocket|EventSource|localStorage|sessionStorage|document\.cookie/);
    }
  });

  it('does not import the API client from anything demo can render', () => {
    for (const f of reachable) expect(read(f), f).not.toMatch(/@\/lib\/api|\.\.\/lib\/api/);
  });

  it('does not import any live (Neon-backed) module from anything demo can render', () => {
    for (const f of reachable) expect(read(f), f).not.toMatch(/@\/live\/|@\/lib\/admin-api|@\/lib\/use-load/);
  });

  it('keeps the API client confined to the auth provider and the live (Neon-backed) modules', () => {
    const importers = walk('src').filter((f) => /\.(ts|tsx)$/.test(f) && /from ['"]@\/lib\/api['"]/.test(read(f)));
    expect(importers).toContain('src/auth/AuthContext.tsx');
    expect(importers.every((f) => f === 'src/auth/AuthContext.tsx' || ['src/pages/LoginPage.tsx', 'src/pages/ForgotPasswordForm.tsx', 'src/pages/ResetPasswordPage.tsx'].includes(f) || LIVE_API_IMPORTERS.test(f))).toBe(true);
  });

  it('demo files never import auth state or create a user/session', () => {
    for (const f of demoFiles) {
      const text = read(f);
      expect(text, f).not.toMatch(/@\/auth\//);
      expect(text, f).not.toMatch(/useAuth|SessionUser|setState\(\{\s*status:\s*'authenticated'/);
    }
  });

  it('shows only a fixed sample vendor name in demo, never the real signed-in user', () => {
    const text = read('src/pages/VendorDashboard.tsx');
    expect(text).toMatch(/demo \? demoVendorName/);
    expect(read('src/demo/DemoApp.tsx')).toContain("vendorName: 'Sample Vendor Co.'");
  });

  it('is gated by the build-time constant and re-checked at runtime', () => {
    expect(read('src/App.tsx')).toMatch(/__DEMO_ENABLED__\s*\?\s*lazy\(/);
    expect(read('src/demo/DemoApp.tsx')).toMatch(/if \(!DEMO_ENABLED\) return <Navigate to="\/login"/);
    expect(read('src/demo/availability.ts')).toMatch(/typeof __DEMO_ENABLED__ !== 'undefined' && __DEMO_ENABLED__ === true/);
    expect(read('src/pages/LoginPage.tsx')).toMatch(/\{DEMO_ENABLED && \(/);
  });
});
