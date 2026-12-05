import type { Route } from '../http/route.js';
import { adminRouter } from './admin.js';
import { changePasswordRoute, loginRoute, logoutRoute, meRoute } from './auth.js';
import { healthDbRoute, healthRoute } from './health.js';
import { setupRoute } from './setup.js';
import { vendorsRoute } from './vendors.js';
import { vendorMeRoute } from './vendor-self.js';
import { vendorSheetsRouter } from './vendor-sheets.js';

/**
 * Route manifest: exact URL path -> route. Each entry has a one-line wrapper in /api so
 * Vercel deploys it as its own function; the local dev server and the tests read this
 * manifest. `tests/api-manifest.test.ts` fails if a manifest entry has no matching /api file.
 * Parameterised admin routes are served by the single catch-all function
 * `api/admin/[...path].ts` (see `adminRouter`).
 */
export const routes: Record<string, Route> = {
  '/api/health': healthRoute,
  '/api/health/db': healthDbRoute,
  '/api/auth/login': loginRoute,
  '/api/auth/logout': logoutRoute,
  '/api/auth/me': meRoute,
  '/api/auth/change-password': changePasswordRoute,
  '/api/vendors': vendorsRoute,
  '/api/vendor/me': vendorMeRoute,
  '/api/setup': setupRoute, // Preview-only first-Admin setup; 404 everywhere else
};

/** Resolves any API path to a route + path params (exact routes first, then the admin router). */
export function resolveRoute(pathname: string): { route: Route; params: Record<string, string> } | null {
  const exact = routes[pathname];
  if (exact) return { route: exact, params: {} };
  return adminRouter.match(pathname) ?? vendorSheetsRouter.match(pathname);
}
