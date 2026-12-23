import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe('the app never uses the network by itself', () => {
  it('has no timer that repeats (setInterval) and no automatic refetch anywhere in the browser code', () => {
    const offenders = files('src').filter((f) => /setInterval\s*\(|refetchInterval|\bpollInterval\b/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('does not check for a newer version on a timer or on window focus', () => {
    const offenders = files('src').filter((f) => /fetch\(\s*['"`]\/index\.html/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
