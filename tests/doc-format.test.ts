import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { documentFormat, documentSources } from '../scripts/doc-format.js';
import { docEtag } from '../server/services/doc-etag.js';
import { DOC_FORMAT } from '../server/services/doc-format.js';

describe('saved worksheet copies', () => {
  it('are thrown away when the code that builds worksheets changes (run "npx tsx scripts/doc-format.ts" if this fails)', () => {
    expect(documentSources()).toContain('server/services/work-dates.ts');
    expect(documentSources()).toContain('shared/sheet-document.ts');
    expect(DOC_FORMAT).toBe(documentFormat());
  });
  it('stay valid from one hour to the next and are renewed after a week at the latest', () => {
    const parts = { kind: 'vendor', userId: 'u', role: 'VENDOR_ADMIN', sheetId: 's' };
    const week = 7 * 86_400_000;
    const start = week * 2900;
    expect(docEtag('f', parts, start + 3 * 3_600_000)).toBe(docEtag('f', parts, start));
    expect(docEtag('f', parts, start + week)).not.toBe(docEtag('f', parts, start));
    expect(docEtag('g', parts, start)).not.toBe(docEtag('f', parts, start));
  });
});

describe('program files in the browser', () => {
  it('are kept for 30 days, and a missing one is "not found" instead of the start page', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: { source: string }[]; headers: { source: string; headers: { key: string; value: string }[] }[] };
    expect(cfg.headers.find((h) => h.source === '/assets/(.*)')?.headers).toEqual([{ key: 'Cache-Control', value: 'public, max-age=2592000, immutable' }]);
    const spa = new RegExp(`^${cfg.rewrites.at(-1)!.source}$`);
    expect(spa.test('/admin/flow')).toBe(true);
    expect(spa.test('/assets/old-file.js')).toBe(false);
    expect(spa.test('/api/health')).toBe(false);
  });
});
