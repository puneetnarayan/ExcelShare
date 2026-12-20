import { noteRequest } from './load-timer';

/** Thin fetch wrapper for the same-origin /api backend. Session cookie is HttpOnly (not readable here). */
/** What really crossed the network for this call: a copy the browser kept and re-checked with the server (304) costs a few hundred bytes, not the full text. */
function wireBytes(path: string, textLength: number): number {
  try {
    const url = new URL(path, location.href).href;
    const entry = performance.getEntriesByName(url, 'resource').at(-1) as PerformanceResourceTiming | undefined;
    if (entry && entry.transferSize > 0 && entry.transferSize < textLength) return entry.transferSize;
    if (entry && entry.transferSize === 0 && entry.encodedBodySize === 0) return 0;
  } catch {
    /* fall back to the text size */
  }
  return textLength;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  /** Lets the request outlive the page (used when leaving). Browsers cap such bodies at about 64 KB. */
  keepalive?: boolean;
}

/** Department chosen in the switcher (super admin). Sent with every request; the server ignores it for everyone else. */
let scopeDepartment: string | null = null;
export const setApiDepartment = (id: string | null) => {
  scopeDepartment = id;
};

async function request<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  let response: Response;
  const startedAt = performance.now();
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(scopeDepartment ? { 'X-Department-Id': scopeDepartment } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Browsers refuse keepalive bodies over ~64 KB; larger saves rely on the local copy instead.
      ...(opts.keepalive && typeof body !== 'undefined' && JSON.stringify(body).length < 60_000 ? { keepalive: true } : {}),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Check your connection and try again.');
  }
  const text = await response.text().catch(() => '');
  noteRequest(path, startedAt, performance.now(), Number(/app;dur=([\d.]+)/.exec(response.headers.get('Server-Timing') ?? '')?.[1] ?? NaN), wireBytes(path, text.length));
  const payload = (() => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  })() as
    | { error?: { code?: string; message?: string; details?: unknown } }
    | null;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload?.error?.code ?? 'error',
      payload?.error?.message ?? `Request failed (${response.status})`,
      payload?.error?.details,
    );
  }
  return payload as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}, opts?: RequestOptions) => request<T>('POST', path, body, opts),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown, opts?: RequestOptions) => request<T>('PUT', path, body, opts),
  delete: <T>(path: string, body: unknown) => request<T>('DELETE', path, body),
};
