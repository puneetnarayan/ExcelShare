import type { Route } from '../http/route.js';
import { loginRoute, logoutRoute, meRoute } from './auth.js';
import { healthDbRoute, healthRoute } from './health.js';
import { vendorsRoute } from './vendors.js';

/**
 * Route manifest: URL path -> route. Each entry has a one-line wrapper in /api so Vercel
 * deploys it as its own function; the local dev server and the tests read this manifest.
 * `tests/api-manifest.test.ts` fails if a manifest entry has no matching /api file.
 */
export const routes: Record<string, Route> = {
  '/api/health': healthRoute,
  '/api/health/db': healthDbRoute,
  '/api/auth/login': loginRoute,
  '/api/auth/logout': logoutRoute,
  '/api/auth/me': meRoute,
  '/api/vendors': vendorsRoute,
};
