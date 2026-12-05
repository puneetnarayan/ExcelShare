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

describe('admin catch-all function', () => {
  it('exists for Vercel and serves every adminRouter pattern', async () => {
    const { existsSync } = await import('node:fs');
    expect(existsSync('api/admin/[...path].ts')).toBe(true);
    const { adminRouter } = await import('../server/routes/admin.js');
    for (const p of ['/api/admin/dashboard', '/api/admin/vendors', '/api/admin/vendors/x/users', '/api/admin/users/x/reset-password', '/api/admin/categories/x', '/api/admin/master-workbooks']) {
      expect(adminRouter.match(p), p).not.toBeNull();
    }
  });
});
