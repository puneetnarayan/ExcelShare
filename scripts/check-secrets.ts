/**
 * Lightweight secret-leak scan: `npm run check:secrets` (run after `npm run build`).
 * 1. No git-tracked file may contain a credential-bearing connection string or key.
 * 2. The built browser bundle (dist/) must not mention DATABASE_URL or server modules.
 * This complements, and does not replace, a dedicated scanner such as gitleaks.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const findings: string[] = [];

// postgres://user:password@host with anything other than the documented placeholder.
const CONNECTION_STRING = /postgres(?:ql)?:\/\/(?!USER:PASSWORD@)[^\s:@/'"`]+:[^\s@'"`]{3,}@/i;
const KEY_PATTERNS: Array<[string, RegExp]> = [
  ['Neon API/role secret', /\bnpg_[A-Za-z0-9]{10,}\b/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Resend API key', /\bre_[A-Za-z0-9]{20,}\b/],
];

const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

for (const file of tracked) {
  if (file === 'package-lock.json' || file === 'scripts/check-secrets.ts') continue;
  if (/^\.env(\.|$)/.test(file) && file !== '.env.example') findings.push(`${file}: environment file would be committed`);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (CONNECTION_STRING.test(text)) findings.push(`${file}: contains a connection string with credentials`);
  for (const [label, re] of KEY_PATTERNS) if (re.test(text)) findings.push(`${file}: looks like a ${label}`);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
if (existsSync('dist')) {
  for (const file of walk('dist').filter((f) => /\.(js|css|html|map)$/.test(f))) {
    const text = readFileSync(file, 'utf8');
    for (const needle of ['DATABASE_URL', '@neondatabase', 'drizzle-orm', 'scrypt$']) {
      if (text.includes(needle)) findings.push(`${file}: browser bundle mentions "${needle}"`);
    }
    if (CONNECTION_STRING.test(text)) findings.push(`${file}: contains a connection string with credentials`);
  }
} else {
  console.log('dist/ not found - skipped browser bundle scan (run `npm run build` first).');
}

if (findings.length) {
  console.error('Potential secret exposure:\n - ' + findings.join('\n - '));
  process.exit(1);
}
console.log(`Secret scan passed (${tracked.length} files checked${existsSync('dist') ? ' + dist bundle' : ''}).`);
