/**
 * Decides whether the frontend-only "Explore Demo" feature may exist in a given build.
 *
 * FAIL CLOSED: the result is `enabled: true` only for a short allow-list of
 * non-production situations. Anything unknown, missing or production-like is disabled.
 * The result is computed at BUILD time (vite.config.ts -> `__DEMO_ENABLED__`), so a
 * disabled build contains no demo code at all.
 *
 * Demo mode is purely a browser-side preview of sample data. It creates no session and
 * no user, and the server has no knowledge of it (see tests/demo-mode.test.ts).
 */
export interface DemoModeInput {
  /** Vercel's VERCEL_ENV: "production" | "preview" | "development" (undefined off Vercel). */
  vercelEnv?: string | undefined;
  /** True when the build runs on Vercel (VERCEL is set). */
  onVercel?: boolean | undefined;
  /** VITE_DEMO_MODE: "true" opts a non-Vercel build in, "false" opts a preview out. */
  explicitFlag?: string | undefined;
  /** True for the local Vite dev server (`vite` / `npm run dev`). */
  isDevServer?: boolean | undefined;
}

export interface DemoModeDecision {
  enabled: boolean;
  reason: string;
}

export function resolveDemoMode(input: DemoModeInput): DemoModeDecision {
  const env = input.vercelEnv?.trim().toLowerCase() || undefined;
  const flag = input.explicitFlag?.trim().toLowerCase();

  // 1. Production is never allowed, regardless of any flag.
  if (env === 'production') return { enabled: false, reason: 'production deployment' };

  // 2. Explicit opt-out always wins.
  if (flag === 'false') return { enabled: false, reason: 'disabled by VITE_DEMO_MODE=false' };

  // 3. Known non-production Vercel environments.
  if (env === 'preview') return { enabled: true, reason: 'Vercel preview deployment' };
  if (env === 'development') return { enabled: true, reason: 'Vercel development environment' };

  // 4. A Vercel build whose environment we cannot identify is treated as production-like.
  if (env !== undefined) return { enabled: false, reason: `unrecognised VERCEL_ENV "${env}"` };
  if (input.onVercel) return { enabled: false, reason: 'Vercel build without a recognisable VERCEL_ENV' };

  // 5. Not on Vercel: local dev server, or an explicit opt-in.
  if (input.isDevServer) return { enabled: true, reason: 'local development server' };
  if (flag === 'true') return { enabled: true, reason: 'explicit VITE_DEMO_MODE=true on a non-Vercel build' };

  // 6. Default: off.
  return { enabled: false, reason: 'not an explicitly configured non-production environment' };
}
