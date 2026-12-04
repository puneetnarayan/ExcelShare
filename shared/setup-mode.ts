/**
 * Build-time decision: may the first-Admin SETUP PAGE exist in this frontend build?
 * Allowed only for Vercel Preview builds and the local dev server; Production and anything
 * unrecognised is disabled (fail closed), so the page's code is absent from those bundles.
 * This is only a UX/bundle gate - the API independently refuses outside Preview
 * (server/config/setup.ts) and is what actually protects the setup.
 */
export function resolveSetupPage(input: { vercelEnv?: string | undefined; onVercel?: boolean | undefined; isDevServer?: boolean | undefined }): boolean {
  const env = input.vercelEnv?.trim().toLowerCase() || undefined;
  if (env === 'preview') return true;
  if (env !== undefined || input.onVercel) return false; // production, development, unknown: no
  return Boolean(input.isDevServer);
}
