import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { can, type Permission } from '../authz/permissions.js';
import { cookieName, isSecureRequest, readCookie } from '../auth/cookies.js';
import { validateSession, type AuthContext } from '../auth/session.js';
import { assertResourceInScope, scopeDepartmentId, type ResourceKind } from '../authz/department-scope.js';
import { ConfigError } from '../config/env.js';
import { recordUsage, usageStore } from '../services/usage.js';
import { openDatabase, type Database, type OpenDatabase } from '../db/client.js';
import {
  HttpError,
  forbidden,
  payloadTooLarge,
  unauthorized,
  unsupportedMediaType,
  validationFailed,
} from './errors.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const UNSAFE_METHODS = new Set<string>(['POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_BODY_BYTES = 1_000_000;

/** Who may call an endpoint. Defaults are explicit: there is no implicit "public". */
export type Policy = 'public' | 'authenticated' | { permission: Permission };

export interface BaseContext {
  request: Request;
  url: URL;
  db: Database;
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
  secure: boolean;
}
export interface AuthedContext extends BaseContext {
  auth: AuthContext;
  /** Department the request is limited to (null = every department, super admin only). */
  departmentId: string | null;
}

interface EndpointDef<S extends z.ZodType | undefined, P extends Policy> {
  policy: P;
  /** Zod schema for the JSON request body. Unknown keys are stripped. */
  body?: S;
  /** Larger body allowance for the few endpoints that carry a whole worksheet (default 1 MB). */
  maxBodyBytes?: number;
  /** Runs first - before CSRF, authentication, body parsing or any database access. May throw an HttpError. */
  precheck?: () => void;
  /** Let a user who still holds a temporary password call this endpoint (me, logout, change-password only). */
  allowPasswordChangeRequired?: boolean;
  handler: (
    ctx: (P extends 'public' ? BaseContext & { auth: AuthContext | null; departmentId: string | null } : AuthedContext) & {
      body: S extends z.ZodType ? z.output<S> : undefined;
      params: Record<string, string>;
    },
  ) => Promise<Response | Record<string, unknown> | unknown[]>;
}

export interface Endpoint {
  policy: Policy;
  body?: z.ZodType;
  maxBodyBytes?: number;
  allowPasswordChangeRequired?: boolean;
  precheck?: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (ctx: any) => Promise<Response | Record<string, unknown> | unknown[]>;
}

export function endpoint<S extends z.ZodType | undefined = undefined, P extends Policy = Policy>(
  def: EndpointDef<S, P>,
): Endpoint {
  return def as unknown as Endpoint;
}

export interface Route {
  /** Methods this route serves (used for 405 Allow headers and the dev server). */
  methods: HttpMethod[];
  handle(request: Request, openDb?: OpenDatabase, params?: Record<string, string>): Promise<Response>;
}

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};

function json(status: number, body: unknown, headers?: ConstructorParameters<typeof Headers>[0]): Response {
  const res = Response.json(body, { status });
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
  if (headers) new Headers(headers).forEach((v, k) => res.headers.append(k, v));
  return res;
}

const SCHEMA_MISMATCH_CODES = new Set(['42703', '42P01']); // undefined_column, undefined_table
const causeOf = (e: unknown): unknown => (e && typeof e === 'object' ? (e as { cause?: unknown }).cause : undefined);
const causeSummary = (e: unknown): string => {
  const c = causeOf(e) ?? e;
  return c instanceof Error ? `${c.name}: ${c.message}` : 'unknown';
};
/** True when Postgres says a column/table the code expects does not exist (also looks through driver wrappers). */
export function isSchemaMismatch(err: unknown): boolean {
  for (let e: unknown = err, i = 0; e && i < 5; e = causeOf(e), i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && SCHEMA_MISMATCH_CODES.has(code)) return true;
    const msg = e instanceof Error ? e.message : '';
    if (/column "[^"]+" (of relation "[^"]+" )?does not exist|relation "[^"]+" does not exist/.test(msg)) return true;
  }
  return false;
}

function errorResponse(err: unknown, requestId: string): Response {
  if (err instanceof HttpError) {
    return json(err.status, { error: { code: err.code, message: err.message, details: err.details, requestId } });
  }
  if (err instanceof ConfigError) {
    // Operators need to know it is a configuration problem; the message never contains secrets.
    console.error(`[${requestId}] configuration error: ${err.message}`);
    return json(503, { error: { code: 'service_unavailable', message: 'Service is not configured', requestId } });
  }
  if (isSchemaMismatch(err)) {
    // The deployed code is newer than the database: a migration has not been applied yet.
    console.error(`[${requestId}] database schema is behind the application (migration not applied): ${causeSummary(err)}`);
    return json(503, {
      error: {
        code: 'migration_required',
        message:
          'The database has not been updated for this version yet. An administrator must run the guarded database migration workflow (plan, then apply), then try again.',
        requestId,
      },
    });
  }
  // Log name + message only: never the request, headers, cookies or connection details.
  const e = err instanceof Error ? err : new Error('Unknown error');
  console.error(`[${requestId}] unhandled ${e.name}: ${e.message}`);
  return json(500, { error: { code: 'internal_error', message: 'Internal server error', requestId } });
}

/** CSRF defence for cookie-authenticated unsafe requests: the Origin must be this site. */
function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin) {
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      /* invalid origin */
    }
    if (originHost && host && originHost === host) return;
    throw forbidden('Cross-origin request rejected');
  }
  if (request.headers.get('sec-fetch-site') === 'same-origin') return;
  throw forbidden('Missing Origin header');
}

async function readJsonBody(request: Request, limit = MAX_BODY_BYTES): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) throw unsupportedMediaType();
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > limit) throw payloadTooLarge();
  const text = await request.text();
  if (text.length > limit) throw payloadTooLarge();
  try {
    return JSON.parse(text);
  } catch {
    throw validationFailed([{ path: '', message: 'Body is not valid JSON' }]);
  }
}

function formatZodIssues(error: z.ZodError) {
  return error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

/**
 * `resources` names the URL parameters that identify department-owned records (param name -> kind). A department administrator
 * who asks for a record of another department gets a 404.
 */
export interface RouteOptions {
  resources?: Record<string, ResourceKind>;
}

export function defineRoute(endpoints: Partial<Record<HttpMethod, Endpoint>>, options: RouteOptions = {}): Route {
  const methods = Object.keys(endpoints) as HttpMethod[];

  async function handle(request: Request, openDb: OpenDatabase = openDatabase, params: Record<string, string> = {}): Promise<Response> {
    const t0 = performance.now();
    const res = await usageStore.run({ queries: 0, bytes: 0 }, () => handleInner(request, openDb, params));
    try {
      res.headers.set('Server-Timing', `app;dur=${(performance.now() - t0).toFixed(0)}`); // lets the Admin's load-time log tell server time from network time
    } catch {
      /* immutable headers: no timing */
    }
    return res;
  }

  async function handleInner(
    request: Request,
    openDb: OpenDatabase = openDatabase,
    params: Record<string, string> = {},
  ): Promise<Response> {
    const requestId = request.headers.get('x-vercel-id') ?? randomUUID();
    const startedAt = performance.now();
    let actor = 'anon';
    let opened: ReturnType<OpenDatabase> | undefined;
    // Lazy: the database is opened only when something needs it (cookie present, handler
    // queries). Unauthenticated 401s and 405s therefore never touch the database.
    const getDb = (): Database => (opened ??= openDb()).db;
    try {
      const method = request.method.toUpperCase();
      const def = (endpoints as Record<string, Endpoint | undefined>)[method];
      if (!def) {
        return json(405, { error: { code: 'method_not_allowed', message: 'Method not allowed', requestId } }, { Allow: methods.join(', ') });
      }
      def.precheck?.();
      if (UNSAFE_METHODS.has(method)) assertSameOrigin(request);

      const url = requestUrl(request);
      const secure = isSecureRequest(url, request.headers);
      let auth: AuthContext | null = null;
      if (def.policy !== 'public' || request.headers.get('cookie')) {
        const token = readCookie(request.headers.get('cookie'), cookieName(secure));
        auth = token ? await validateSession(getDb(), token) : null;
        if (auth) actor = auth.user.role === 'ADMIN' ? 'admin' : 'vendor';
      }
      if (def.policy !== 'public') {
        if (!auth) throw unauthorized();
        if (typeof def.policy === 'object' && !can(auth.user.role, def.policy.permission)) throw forbidden();
        if (auth.user.mustChangePassword && !def.allowPasswordChangeRequired) {
          throw new HttpError(403, 'password_change_required', 'You must change your temporary password before continuing');
        }
      }

      if (auth && options.resources) {
        for (const [name, kind] of Object.entries(options.resources)) {
          const value = params[name];
          if (value) await assertResourceInScope(getDb(), auth.user, kind, value);
        }
      }

      let body: unknown;
      if (def.body) {
        const parsed = def.body.safeParse(await readJsonBody(request, def.maxBodyBytes));
        if (!parsed.success) throw validationFailed(formatZodIssues(parsed.error));
        body = parsed.data;
      }

      const result = await def.handler({
        request,
        url,
        get db() {
          return getDb();
        },
        requestId,
        ipAddress: request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
        userAgent: request.headers.get('user-agent'),
        secure,
        auth,
        /** Department the request is limited to (null = every department, super admin only). */
        departmentId: auth ? scopeDepartmentId(auth.user, request) : null,
        body,
        params,
      });
      if (result instanceof Response) {
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!result.headers.has(k)) result.headers.set(k, v);
        return result;
      }
      return json(200, result);
    } catch (err) {
      return errorResponse(err, requestId);
    } finally {
      if (opened) {
        // Add this request's database traffic to the "Network usage by action" log (best effort), then release the connection.
        const counter = usageStore.getStore();
        if (counter) {
          const url = requestUrl(request);
          await recordUsage(opened.db, { method: request.method.toUpperCase(), path: url.pathname, page: request.headers.get('x-page'), tab: request.headers.get('x-tab'), view: request.headers.get('x-view'), actor, counter: { ...counter }, ms: performance.now() - startedAt });
        }
        await opened.close().catch(() => undefined);
      }
    }
  }

  return { methods, handle };
}

/** The address of a request. The platform sometimes hands over only the path (after a rewrite): then the Host header completes it. */
export function requestUrl(request: Request): URL {
  try {
    return new URL(request.url);
  } catch {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? 'localhost';
    const proto = request.headers.get('x-forwarded-proto') ?? 'https';
    return new URL(request.url, `${proto}://${host}`);
  }
}

/** Adapter to the Vercel Functions Web-handler signature. */
export function toVercelHandler(route: Route) {
  return { fetch: (request: Request) => route.handle(request) };
}

export { json };
