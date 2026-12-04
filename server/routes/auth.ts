import { loginSchema } from '../../shared/schemas/auth.js';
import { buildSessionCookie, clearSessionCookie } from '../auth/cookies.js';
import { revokeSession } from '../auth/session.js';
import { defineRoute, endpoint, json } from '../http/route.js';
import { recordActivity } from '../services/audit.js';
import { login } from '../services/auth.js';

export const loginRoute = defineRoute({
  POST: endpoint({
    policy: 'public',
    body: loginSchema,
    handler: async ({ db, body, ipAddress, userAgent, requestId, secure }) => {
      const result = await login(db, body.email, body.password, { ipAddress, userAgent, requestId });
      return json(200, { user: result.user }, { 'Set-Cookie': buildSessionCookie(result.token, result.expiresAt, secure) });
    },
  }),
});

export const logoutRoute = defineRoute({
  POST: endpoint({
    policy: 'public',
    handler: async ({ db, auth, secure, ipAddress, userAgent, requestId }) => {
      if (auth) {
        await revokeSession(db, auth.sessionId);
        await recordActivity(db, {
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'auth.logout',
          entityType: 'session',
          entityId: auth.sessionId,
          ipAddress,
          userAgent,
          requestId,
        });
      }
      // Always clear the cookie, even if the session was already gone.
      return json(200, { ok: true }, { 'Set-Cookie': clearSessionCookie(secure) });
    },
  }),
});

export const meRoute = defineRoute({
  GET: endpoint({
    policy: 'authenticated',
    handler: async ({ auth }) => ({ user: auth.user }),
  }),
});
