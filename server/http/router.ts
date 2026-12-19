import type { OpenDatabase } from '../db/client.js';
import { json, requestUrl, type HttpMethod, type Route } from './route.js';

export interface PatternRoute {
  /** e.g. /api/admin/vendors/:id/users */
  pattern: string;
  route: Route;
}

interface Compiled extends PatternRoute {
  segments: string[];
}

/**
 * Tiny path-pattern router so one Vercel function can serve a whole API area. This keeps
 * the deployment's function count low (Vercel limits functions per deployment on small
 * plans). `:name` segments capture a single path segment; everything else matches exactly.
 */
export function createRouter(table: PatternRoute[]) {
  const compiled: Compiled[] = table.map((e) => ({ ...e, segments: e.pattern.split('/').filter(Boolean) }));
  const methods = [...new Set(compiled.flatMap((c) => c.route.methods))] as HttpMethod[];

  function match(pathname: string): { route: Route; params: Record<string, string> } | null {
    const parts = pathname.split('/').filter(Boolean);
    for (const c of compiled) {
      if (c.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length && ok; i++) {
        const seg = c.segments[i]!;
        if (seg.startsWith(':')) {
          try {
            params[seg.slice(1)] = decodeURIComponent(parts[i]!);
          } catch {
            ok = false;
          }
        } else ok = seg === parts[i];
      }
      if (ok) return { route: c.route, params };
    }
    return null;
  }

  const route: Route = {
    methods,
    async handle(request: Request, openDb?: OpenDatabase) {
      const hit = match(requestUrl(request).pathname);
      if (!hit) return json(404, { error: { code: 'not_found', message: 'Not found' } });
      return hit.route.handle(request, openDb, hit.params);
    },
  };
  return { route, match };
}
