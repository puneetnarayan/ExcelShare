import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDateTime } from '@shared/format-datetime';
import { api } from '@/lib/api';

interface DbStatus {
  status: string;
  database: 'connected' | 'unavailable';
  checkedAt?: string;
  databaseType?: string;
  databaseName?: string;
  storageUsedBytes?: number | null;
}
type View = { kind: 'loading' } | { kind: 'ok'; data: DbStatus; lastOk: Date } | { kind: 'down'; lastOk: Date | null };

const REFRESH_MS = 60_000;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/**
 * Persistent footer: a real database round-trip, repeated every minute while the tab is visible.
 * Everything shown comes from /api/health/db, which never returns credentials or hosts.
 */
export function StatusBar() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const lastOk = useRef<Date | null>(null);
  const inFlight = useRef(false);

  const check = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await api.get<DbStatus>('/api/health/db');
      lastOk.current = data.checkedAt ? new Date(data.checkedAt) : new Date();
      setView({ kind: 'ok', data, lastOk: lastOk.current });
    } catch {
      setView({ kind: 'down', lastOk: lastOk.current });
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void check();
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (!timer) timer = setInterval(() => void check(), REFRESH_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else {
        void check();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [check]);

  const state = view.kind === 'ok' ? 'connected' : view.kind === 'down' ? 'unavailable' : 'checking';
  const dot = state === 'connected' ? 'bg-emerald-500' : state === 'unavailable' ? 'bg-red-500' : 'bg-amber-400 animate-pulse';
  const label = state === 'connected' ? 'Database connected' : state === 'unavailable' ? 'Database unavailable' : 'Checking database…';
  const data = view.kind === 'ok' ? view.data : null;
  const when = view.kind === 'ok' ? view.lastOk : view.kind === 'down' ? view.lastOk : null;

  return (
    <footer
      role="contentinfo"
      aria-label="System status"
      data-testid="status-bar"
      data-state={state}
      className="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center gap-x-4 gap-y-0.5 border-t border-navy-200 bg-white px-4 py-1.5 text-xs text-navy-700"
    >
      <span className="flex items-center gap-1.5 font-medium" role="status">
        <span className={`inline-block size-2.5 rounded-full ${dot}`} aria-hidden="true" />
        {label}
      </span>
      {data?.databaseType && (
        <span data-testid="status-db">
          {data.databaseType}
          {data.databaseName ? ` · ${data.databaseName}` : ''}
        </span>
      )}
      {data && data.storageUsedBytes != null && <span data-testid="status-storage">Storage used: {formatBytes(data.storageUsedBytes)}</span>}
      {data && data.storageUsedBytes === null && <span>Storage: not available</span>}
      <span className="ml-auto text-navy-500" data-testid="status-checked">
        {when ? `Last successful check: ${formatDateTime(when)}` : state === 'unavailable' ? 'No successful check yet' : ''}
      </span>
      {state === 'unavailable' && (
        <button type="button" className="underline" onClick={() => void check()}>
          Retry
        </button>
      )}
    </footer>
  );
}
