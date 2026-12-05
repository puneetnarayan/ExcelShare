/**
 * Session cookie helpers.
 * - HttpOnly: not readable from JavaScript (mitigates XSS token theft).
 * - SameSite=Lax + server-side Origin checks on unsafe methods: CSRF defence.
 * - On HTTPS the `__Host-` prefix is used, which forces Secure, Path=/ and no Domain.
 */
const BASE_NAME = 'bhq_session';

export const isSecureRequest = (url: URL, headers: Headers): boolean =>
  url.protocol === 'https:' || headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';

export const cookieName = (secure: boolean): string => (secure ? `__Host-${BASE_NAME}` : BASE_NAME);

export function buildSessionCookie(token: string, expiresAt: Date, secure: boolean): string {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  return [
    `${cookieName(secure)}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    `Expires=${expiresAt.toUTCString()}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearSessionCookie(secure: boolean): string {
  return [
    `${cookieName(secure)}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim() || null;
  }
  return null;
}
