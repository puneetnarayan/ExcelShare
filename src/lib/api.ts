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

/**
 * Worksheet documents are large and rarely change. The browser keeps the last copy; this remembers its ETag and sends it in our own
 * header too, because the hosting platform can answer the standard If-None-Match itself without the server ever seeing it (then the
 * database would still be read in full). The server replies 304 when the copy is current, and the browser supplies its saved body.
 */
const DOC_PATH = /\/(document|vendor-view)$/;
const ETAG_KEY = 'bhq-doc-etags';
function etagMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ETAG_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
function rememberEtag(path: string, etag: string | null): void {
  try {
    const map = etagMap();
    if (etag) map[path] = etag;
    else delete map[path];
    const keys = Object.keys(map);
    for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete map[k];
    localStorage.setItem(ETAG_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable: the document is simply downloaded each time */
  }
}

/** One id per page load (a new browser tab or a reload gets a new one) and a number that moves on each time the page address changes: the "Network graph" and "Network usage by browser tab" pages group the database traffic by them. */
const TAB_ID = (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`).slice(0, 36);
let viewPath = '';
let viewNo = 0;
function currentView(): string {
  if (location.pathname !== viewPath) {
    viewPath = location.pathname;
    viewNo += 1;
  }
  return String(viewNo);
}

/** The page a request comes from. Of the address behind the "?" only the workbook being compared is told. */
const pageNow = (): string => {
  const workbook = location.pathname.startsWith('/admin/compare') ? new URLSearchParams(location.search).get('workbook') : null;
  return workbook ? `${location.pathname}?workbook=${encodeURIComponent(workbook)}` : location.pathname;
};

async function request<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}, skipEtag = false): Promise<T> {
  let response: Response;
  const startedAt = performance.now();
  const isDoc = method === 'GET' && DOC_PATH.test(path.split('?')[0]!);
  const known = isDoc && !skipEtag ? etagMap()[path] : undefined;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(scopeDepartment ? { 'X-Department-Id': scopeDepartment } : {}), ...(known ? { 'X-Doc-Etag': known } : {}), 'X-Page': pageNow(), 'X-Tab': TAB_ID, 'X-View': currentView() },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Browsers refuse keepalive bodies over ~64 KB; larger saves rely on the local copy instead.
      ...(opts.keepalive && typeof body !== 'undefined' && JSON.stringify(body).length < 60_000 ? { keepalive: true } : {}),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Check your connection and try again.');
  }
  if (isDoc) {
    // 304 with no saved body (the browser dropped its copy): forget the tag and ask again without it.
    if (response.status === 304) {
      rememberEtag(path, null);
      return request<T>(method, path, body, opts, true);
    }
    if (response.ok) rememberEtag(path, response.headers.get('etag'));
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

/** A file made by the server. `X-Backup-Bytes` tells its full size, so a download that was cut off is noticed. */
async function download(path: string): Promise<{ blob: Blob; records: number }> {
  const failed = (message: string, status = 0, code = 'network_error') => new ApiError(status, code, message);
  let response: Response;
  let blob: Blob;
  try {
    response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'X-Page': pageNow(), 'X-Tab': TAB_ID, 'X-View': currentView() } });
    blob = await response.blob();
  } catch {
    throw failed('The download was interrupted. Check your connection and try again.');
  }
  if (!response.ok) {
    const payload = await blob.text().then((t) => JSON.parse(t) as { error?: { code?: string; message?: string } }).catch(() => null);
    throw failed(payload?.error?.message ?? `Request failed (${response.status})`, response.status, payload?.error?.code ?? 'error');
  }
  if (blob.size !== Number(response.headers.get('X-Backup-Bytes'))) throw failed('The file arrived incomplete. Please try again.');
  return { blob, records: Number(response.headers.get('X-Backup-Records')) };
}

export const api = {
  download,
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}, opts?: RequestOptions) => request<T>('POST', path, body, opts),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown, opts?: RequestOptions) => request<T>('PUT', path, body, opts),
  delete: <T>(path: string, body: unknown) => request<T>('DELETE', path, body),
};
