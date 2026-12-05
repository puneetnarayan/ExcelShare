import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveSetupPage } from '../shared/setup-mode.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
function bundleFor(env: Record<string, string>): string {
  const out = mkdtempSync(join(tmpdir(), 'bhq-setup-build-'));
  dirs.push(out);
  const clean: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['VERCEL', 'VERCEL_ENV', 'VITE_DEMO_MODE', 'DATABASE_URL', 'ADMIN_SETUP_SECRET']) delete clean[k];
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir'], { env: { ...clean, ...env }, stdio: 'ignore' });
  return walk(out).filter((f) => /\.(js|html|css)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
}
const MARKER = 'Initial administrator setup';

describe('resolveSetupPage', () => {
  it('is true only for Vercel preview or the local dev server', () => {
    expect(resolveSetupPage({ vercelEnv: 'preview', onVercel: true })).toBe(true);
    expect(resolveSetupPage({ isDevServer: true })).toBe(true);
    for (const env of ['production', 'development', 'staging']) expect(resolveSetupPage({ vercelEnv: env, onVercel: true, isDevServer: true })).toBe(false);
    expect(resolveSetupPage({ onVercel: true })).toBe(false);
    expect(resolveSetupPage({})).toBe(false);
  });
});

describe('the setup page is absent from every non-Preview bundle', () => {
  it.each([
    ['Vercel Production', { VERCEL: '1', VERCEL_ENV: 'production' }],
    ['Production with every opt-in flag', { VERCEL: '1', VERCEL_ENV: 'production', VITE_DEMO_MODE: 'true' }],
    ['unknown Vercel env', { VERCEL: '1', VERCEL_ENV: 'staging' }],
    ['plain local build', {}],
  ])('%s', (_n, env) => {
    expect(bundleFor(env).includes(MARKER)).toBe(false);
  });
  it('is present in a Vercel Preview bundle', () => {
    expect(bundleFor({ VERCEL: '1', VERCEL_ENV: 'preview' }).includes(MARKER)).toBe(true);
  });
});

describe('the Preview warning banner', () => {
  it('is in Preview bundles and never in Production bundles', () => {
    const BANNER = 'shared live database';
    expect(bundleFor({ VERCEL: '1', VERCEL_ENV: 'preview' }).includes(BANNER)).toBe(true);
    expect(bundleFor({ VERCEL: '1', VERCEL_ENV: 'production' }).includes(BANNER)).toBe(false);
  });
});
