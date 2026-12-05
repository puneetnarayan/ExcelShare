/**
 * Runtime guard for the demo. Reads the build-time constant and FAILS CLOSED: if the
 * constant is missing (misconfigured build, tests) or anything other than literal `true`,
 * the demo is unavailable.
 *
 * Exported as a plain `const` (not a function) so the bundler can fold it to `false` and
 * remove every branch guarded by it from builds where the demo is not allowed.
 */
export const DEMO_ENABLED: boolean = typeof __DEMO_ENABLED__ !== 'undefined' && __DEMO_ENABLED__ === true;
