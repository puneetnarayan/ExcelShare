import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** A file that went missing while a new version was being put online must not leave an empty page (see public/boot.js). */
describe('repair of a failed start', () => {
  const html = readFileSync('index.html', 'utf8');
  const boot = readFileSync('public/boot.js', 'utf8');
  it('is loaded before the app, as a file of our own (the security policy allows no script inside the page)', () => {
    expect(html.indexOf('<script src="/boot.js"></script>')).toBeGreaterThan(0);
    expect(html.indexOf('/boot.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });
  it('asks again past the browser memory and opens the page again at most once a minute', () => {
    expect(boot).toContain("cache: 'reload'");
    expect(boot.match(/location\.reload\(\)/g)).toHaveLength(1);
    expect(boot).toContain('if (tried()) return message();');
  });
});
