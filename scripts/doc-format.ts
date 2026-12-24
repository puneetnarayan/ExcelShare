import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Works out the "document format" id: a fingerprint of the server code that builds worksheet documents (every file it uses, found by
 * following the imports). Browsers keep their saved worksheets across releases as long as this id stays the same, so a release that
 * only changes screens no longer makes everybody download every worksheet again.
 *
 * tests/doc-format.test.ts fails when the code changed and the stored id did not. To update it: npx tsx scripts/doc-format.ts
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = join(root, 'server/services/doc-format.ts');
const ROOTS = ['server/services/sheet-document.ts', 'server/services/vendor-sheets.ts', 'server/services/vendor-review.ts'];

export function documentSources(): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file) || file === TARGET) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'(\.[^']+)'/gm)) {
      const next = join(dirname(file), m[1]!.replace(/\.js$/, '.ts'));
      const found = [next, `${next}.ts`].find((p) => p.endsWith('.ts') && existsSync(p));
      if (!found) throw new Error(`Cannot follow ${m[1]} in ${relative(root, file)}`);
      visit(found);
    }
  };
  for (const r of ROOTS) visit(join(root, r));
  return [...seen].map((f) => relative(root, f)).sort();
}

export function documentFormat(): string {
  const h = createHash('sha256');
  for (const f of documentSources()) h.update(`${f}\u0000${readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n')}\u0000`);
  return h.digest('hex').slice(0, 16);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const id = documentFormat();
  writeFileSync(TARGET, `/** Fingerprint of the code that builds worksheet documents. Written by scripts/doc-format.ts; do not edit by hand. */\nexport const DOC_FORMAT = '${id}';\n`);
  console.log(`Document format ${id} (${documentSources().length} files)`);
}
