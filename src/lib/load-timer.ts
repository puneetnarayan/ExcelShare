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

/** Seconds since the link was pressed (or since the tab was opened), measured now. */
export function secondsSincePress(): number {
  return Math.max(0, (performance.now() - pressedAt) / 1000);
}

/**
 * Where the load time goes (shown to the Admin next to "Loaded in"): the time between named stages, in seconds.
 * "wait" is everything before the editor starts: fetching the workbook, downloading the page code and building the data.
 */
const stages: [string, number][] = [];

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
  return parts.join(' · ');
}

/** The last workbook opening times, kept on this device for the Admin's Activity log page. */
export interface LoadLogEntry {
  at: string;
  page: string;
  took: number;
  detail: string;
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
