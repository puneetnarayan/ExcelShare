import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Real production builds with different environments. Proves the demo is not merely
 * hidden: in disallowed environments its code and button text are absent from the bundle.
 */
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

function build(env: Record<string, string>) {
  const out = mkdtempSync(join(tmpdir(), 'bhq-demo-build-'));
  dirs.push(out);
  const clean: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['VERCEL', 'VERCEL_ENV', 'VITE_DEMO_MODE', 'DATABASE_URL']) delete clean[k];
  const stdout = execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir'], {
    env: { ...clean, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const files = walk(out).filter((f) => /\.(js|html|css)$/.test(f));
  const bundle = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  return { stdout, bundle };
}

const MARKERS = ['Explore Demo', 'Demo Mode', 'demo-banner', 'Sample Vendor Co.'];

describe('production builds exclude the demo entirely', () => {
  it.each([
    ['Vercel Production', { VERCEL: '1', VERCEL_ENV: 'production' }, 'production deployment'],
    ['Production even with VITE_DEMO_MODE=true', { VERCEL: '1', VERCEL_ENV: 'production', VITE_DEMO_MODE: 'true' }, 'production deployment'],
    ['unknown Vercel environment', { VERCEL: '1', VERCEL_ENV: 'staging' }, 'unrecognised'],
    ['Vercel build with no VERCEL_ENV', { VERCEL: '1' }, 'without a recognisable'],
    ['plain local production build (no flags)', {}, 'not an explicitly configured'],
    ['preview explicitly opted out', { VERCEL: '1', VERCEL_ENV: 'preview', VITE_DEMO_MODE: 'false' }, 'VITE_DEMO_MODE=false'],
  ])('%s: no demo button or code in the bundle', (_name, env, reason) => {
    const { stdout, bundle } = build(env);
    expect(stdout).toContain('Demo mode: disabled');
    expect(stdout).toContain(reason);
    for (const marker of MARKERS) expect(bundle.includes(marker), `"${marker}" leaked into a build where demo must be disabled`).toBe(false);
    // The login screen itself must still be there.
    expect(bundle).toContain('Sign in');
  });
});

describe('allowed environments include the demo', () => {
  it.each([
    ['Vercel Preview', { VERCEL: '1', VERCEL_ENV: 'preview' }],
    ['explicit opt-in on a non-Vercel build', { VITE_DEMO_MODE: 'true' }],
  ])('%s: demo button and banner are present', (_name, env) => {
    const { stdout, bundle } = build(env);
    expect(stdout).toContain('Demo mode: ENABLED');
    expect(bundle).toContain('Explore Demo');
    expect(bundle).toContain('Demo Mode');
  });

  it('never embeds database configuration in any build', () => {
    const { bundle } = build({ VERCEL: '1', VERCEL_ENV: 'preview', DATABASE_URL: 'postgresql://x:y@h/db' });
    expect(bundle).not.toMatch(/DATABASE_URL|postgres(ql)?:\/\//);
  });
});
