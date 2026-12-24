import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = resolve(ROOT, 'src');

/** The file an import names, or null for a package. */
function fileOf(spec: string, from: string): string | null {
  const base = spec.startsWith('@/') ? resolve(SRC, spec.slice(2)) : spec.startsWith('@shared/') ? resolve(ROOT, 'shared', spec.slice(8)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  const bare = base.replace(/\.js$/, '');
  return [base, `${bare}.ts`, `${bare}.tsx`, `${bare}/index.ts`].find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
}

/** Every file downloaded together with `entry`: what it imports directly, not what it loads on demand with import(). */
function loadedWith(entry: string): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
      const next = fileOf(m[1]!, file);
      if (next && /\.tsx?$/.test(next)) walk(next);
    }
  };
  walk(entry);
  return [...seen].map((f) => relative(SRC, f));
}

const pages = readFileSync(resolve(SRC, 'live/pages.ts'), 'utf8');
const pageFiles = [...pages.matchAll(/import\('\.\/(\w+)'\)/g)].map((m) => `live/${m[1]}.tsx`);

describe('page code is downloaded when the page is opened', () => {
  it('starting the app downloads no page', () => {
    const start = loadedWith(resolve(SRC, 'main.tsx'));
    expect(start).toContain('live/pages.ts');
    expect(start).toContain('live/AppShell.tsx');
    expect(pageFiles.length).toBeGreaterThan(20);
    expect(start.filter((f) => pageFiles.includes(f))).toEqual([]);
    expect(start.filter((f) => /SheetEngine|lib\/export\//.test(f))).toEqual([]);
  });

  it('the pages vendors open bring no Admin page with them', () => {
    const vendor = [...pages.slice(pages.indexOf('VENDOR_PAGES')).matchAll(/Page: (\w+)/g)].map((m) => `live/${m[1]}.tsx`);
    expect(vendor).toContain('live/VendorWorkbookPage.tsx');
    for (const page of vendor) {
      const others = loadedWith(resolve(SRC, page)).filter((f) => pageFiles.includes(f) && f !== page);
      expect({ page, others }).toEqual({ page, others: [] });
    }
  });
});
