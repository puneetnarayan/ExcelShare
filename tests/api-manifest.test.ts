import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { routes } from '../server/routes/index.js';

describe('api manifest', () => {
  it('has a Vercel function file for every route', () => {
    for (const path of Object.keys(routes)) {
      const rel = path.replace(/^\//, '');
      const candidates = [`${rel}.ts`, `${rel}/index.ts`];
      expect(candidates.some((c) => existsSync(c)), `${path} -> ${candidates.join(' or ')}`).toBe(true);
    }
  });
});
