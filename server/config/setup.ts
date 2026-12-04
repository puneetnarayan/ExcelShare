import { createHash, timingSafeEqual } from 'node:crypto';
import { notFound } from '../http/errors.js';

export const SETUP_SECRET_ENV = 'ADMIN_SETUP_SECRET';
export const SETUP_SECRET_MIN_LENGTH = 32;

export type SetupGate =
  /** Not a Vercel Preview deployment: the setup does not exist (404). */
  | { state: 'unavailable' }
  /** Preview, but the secret is missing or too short: setup stays closed. */
  | { state: 'not_configured' }
  | { state: 'open'; secret: string };

/**
 * The first-Admin setup is reachable ONLY on a Vercel Preview deployment, decided on the
 * server from VERCEL_ENV (set by Vercel, not by the browser). Everything else - Production,
 * Vercel "development", local runs, unknown values - is unavailable. Fail closed.
 * Must be called at request time so the decision is never cached across environments.
 */
export function getSetupGate(env: NodeJS.ProcessEnv = process.env): SetupGate {
  if (env.VERCEL_ENV?.trim().toLowerCase() !== 'preview') return { state: 'unavailable' };
  const secret = env[SETUP_SECRET_ENV];
  if (!secret || secret.length < SETUP_SECRET_MIN_LENGTH) return { state: 'not_configured' };
  return { state: 'open', secret };
}

/** Throws a plain 404 unless this is a Preview deployment (used before any parsing or DB access). */
export function assertSetupAvailableHere(): void {
  if (getSetupGate().state === 'unavailable') throw notFound();
}

/** Constant-time comparison (hashes first so lengths never leak). */
export function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
