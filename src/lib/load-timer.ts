/**
 * Measures "link pressed → workbook displayed". A link opened in a new tab starts the page clock at the press, so the
 * time is simply `performance.now()` when the workbook is shown. For a link followed inside the same tab the press is
 * recorded here (capture phase, so it happens before the router handles the click).
 */
let pressedAt = 0;
let installed = false;

export function installLoadTimer(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener(
    'click',
    (e) => {
      if (e.target instanceof Element && e.target.closest('a[href]')) pressedAt = performance.now();
    },
    true,
  );
}

/** Seconds between the link press and a moment taken from performance.now(). */
export function secondsAt(ms: number): number {
  return Math.max(0, (ms - pressedAt) / 1000);
}

/** Seconds since the link was pressed (or since the tab was opened), measured now. */
export function secondsSincePress(): number {
  return Math.max(0, (performance.now() - pressedAt) / 1000);
}

/**
 * Where the load time goes (shown to the Admin next to "Loaded in"): the time between named stages, in seconds.
 * "wait" is everything before the editor starts: fetching the workbook, downloading the page code and building the data.
 */
const stages: [string, number][] = [];

/** The API calls made since the link was pressed (start/end in ms on the page clock; `server` = the server's own time when it reports one). */
const requests: { path: string; start: number; end: number; server: number; bytes: number }[] = [];
export function noteRequest(path: string, start: number, end: number, server: number, bytes = 0): void {
  requests.push({ path, start, end, server, bytes });
  if (requests.length > 200) requests.splice(0, 100);
}
/** When named page code (the workbook page's own chunk) finished loading, in ms on the page clock. */
const events = new Map<string, number>();
export function markEvent(name: string): void {
  if (!events.has(name)) events.set(name, performance.now());
}

/** "api: 3 calls over 1.2 s; slowest /api/..../document 0.9 s (server 0.6 s)" for the calls between the press and the editor starting. */
function requestReport(until: number): string {
  const mine = requests.filter((r) => r.start >= pressedAt && r.end <= until);
  if (!mine.length) return 'data 0 KB · api: none';
  const span = (Math.max(...mine.map((r) => r.end)) - Math.min(...mine.map((r) => r.start))) / 1000;
  const slow = mine.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const short = slow.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').split('?')[0];
  const kb = Math.round(mine.reduce((n, r) => n + r.bytes, 0) / 1024);
  return `data ${kb} KB · api: ${mine.length} calls over ${span.toFixed(1)} s; slowest ${short} ${((slow.end - slow.start) / 1000).toFixed(1)} s${Number.isFinite(slow.server) ? ` (server ${(slow.server / 1000).toFixed(1)} s)` : ''}`;
}

export function resetStages(): void {
  stages.length = 0;
}

export function markStage(name: string): void {
  stages.push([name, performance.now()]);
}

export function stageReport(): string {
  let prev = pressedAt;
  const parts: string[] = [];
  for (const [name, at] of stages) {
    parts.push(`${name === 'start' ? 'wait' : name} ${Math.max(0, (at - prev) / 1000).toFixed(1)}`);
    prev = at;
  }
  parts.push(`display ${Math.max(0, (performance.now() - prev) / 1000).toFixed(1)}`);
  const start = stages.find(([n]) => n === 'start')?.[1];
  const code = events.get('page code');
  if (start !== undefined) parts.push(requestReport(start));
  if (code !== undefined && code >= pressedAt) parts.push(`page code ready at ${((code - pressedAt) / 1000).toFixed(1)} s`);
  return parts.join(' · ');
}

/** The last workbook opening times, kept on this device for the Admin's Activity log page. */
export interface LoadLogEntry {
  at: string;
  page: string;
  took: number;
  detail: string;
  /** Department, package, vendor and workbook name. */
  label?: string;
}
const LOAD_LOG_KEY = 'bhq-load-log';
export function recordLoad(entry: LoadLogEntry): void {
  try {
    const list = readLoadLog();
    list.unshift(entry);
    localStorage.setItem(LOAD_LOG_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    /* private mode: just not kept */
  }
}
export function readLoadLog(): LoadLogEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(LOAD_LOG_KEY) ?? '[]');
    return Array.isArray(v) ? (v as LoadLogEntry[]) : [];
  } catch {
    return [];
  }
}
export function clearLoadLog(): void {
  try {
    localStorage.removeItem(LOAD_LOG_KEY);
  } catch {
    /* ignore */
  }
}
