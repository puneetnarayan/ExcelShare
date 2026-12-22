import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDateOnly, formatDateTime } from '@shared/format-datetime';
import { api } from '@/lib/api';
import { adminApi } from '@/lib/admin-api';
import type { NeonCapacity } from '@shared/schemas/reports';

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

const GB = 1024 ** 3;

function Allowance({ label, used, limit, text, testId }: { label: string; used: number | null; limit: number; text: string; testId: string }) {
  const pct = used != null && limit > 0 ? Math.min(100, (used / limit) * 100) : null;
  const tone = pct == null ? '' : pct >= 90 ? 'bg-red-400' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <div data-testid={testId}>
      <p>{label}: <span className="font-semibold text-white">{text}</span></p>
      {pct != null && (
        <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-white/15" role="img" aria-label={`${label}: ${pct.toFixed(1)}% of the allowance used`}>
          <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

/** What this month has used of each Neon allowance (Free plan figures; see NEON_*_LIMIT env names in .env.example). Shown to the super admin only. */
function AllowanceRows({ neon }: { neon: NeonCapacity }) {
  const none = 'not available';
  if (!neon.configured) {
    return <p data-testid="status-neon-unavailable" className="text-navy-300">Neon allowances: {none} (needs NEON_API_KEY)</p>;
  }
  if (neon.error) {
    return <p data-testid="status-neon-unavailable" className="text-navy-300">Neon allowances: {none}. Neon said: <span className="text-white">{neon.error}</span></p>;
  }
  const own = neon.projects.find((p) => p.current) ?? null;
  const transfer = own?.transferBytes ?? null;
  const computeSec = own?.computeSeconds ?? null;
  const used = own?.usedBytes ?? null;
  const cuh = (s: number) => `${(s / 3600).toFixed(1)} CU-hrs`;
  return (
    <div className="space-y-1 border-t border-white/10 pt-1" data-testid="status-allowances">
      <p className="font-medium text-white">Neon allowances</p>
      <Allowance testId="allow-storage" label="Storage per project" used={used} limit={neon.perProjectLimitBytes} text={used == null ? none : `${formatBytes(used)} of ${formatBytes(neon.perProjectLimitBytes)}`} />
      <Allowance testId="allow-total" label="Total storage (account)" used={neon.usedBytes} limit={neon.totalLimitBytes} text={`${formatBytes(neon.usedBytes)} of ${formatBytes(neon.totalLimitBytes)}`} />
      <Allowance testId="allow-transfer" label="Network transfer" used={transfer} limit={neon.transferLimitBytes} text={transfer == null ? none : `${(transfer / GB).toFixed(2)} GB of ${(neon.transferLimitBytes / GB).toFixed(0)} GB · ${(Math.max(0, neon.transferLimitBytes - transfer) / GB).toFixed(2)} GB left`} />
      <Allowance testId="allow-projects" label="Projects" used={neon.projects.length} limit={neon.projectsLimit} text={`${neon.projects.length} of ${neon.projectsLimit}`} />
      <Allowance testId="allow-compute" label="Compute" used={computeSec} limit={neon.computeLimitSeconds} text={computeSec == null ? none : `${cuh(computeSec)} of ${(neon.computeLimitSeconds / 3600).toFixed(0)} CU-hrs`} />
      {own?.resetsAt && <p data-testid="allow-resets" className="text-navy-300">Transfer and compute reset on <span className="font-semibold text-white">{formatDateOnly(own.resetsAt)}</span></p>}
    </div>
  );
}

/**
 * Database status in the side panel (it used to be a bar at the bottom of the page): a real database round-trip, repeated every minute while the tab is visible.
 * Everything shown comes from /api/health/db, which never returns credentials or hosts.
 */
export function StatusBar({ open = true }: { open?: boolean }) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const lastOk = useRef<Date | null>(null);
  const inFlight = useRef(false);
  const planAsked = useRef(false);
  const [planBytes, setPlanBytes] = useState<number | null>(null);
  const [neon, setNeon] = useState<NeonCapacity | null>(null);

  const check = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await api.get<DbStatus>('/api/health/db');
      lastOk.current = data.checkedAt ? new Date(data.checkedAt) : new Date();
      setView({ kind: 'ok', data, lastOk: lastOk.current });
      // Total storage this database may use (the plan limit per project; NEON_PROJECT_LIMIT_GB overrides it). Admin only.
      if (!planAsked.current) {
        planAsked.current = true;
        void adminApi.storageReport().then((r) => { setPlanBytes(r.neon.perProjectLimitBytes); setNeon(r.neon); }).catch(() => undefined);
      }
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

  const used = data?.storageUsedBytes ?? null;
  const pct = used != null && planBytes ? Math.min(100, (used / planBytes) * 100) : null;

  return (
    <section role="contentinfo" aria-label="System status" data-testid="status-bar" data-state={state} className="shrink-0 border-t border-white/10 px-2 py-2 text-[11px] leading-tight text-navy-200">
      <p className="flex items-center gap-1.5 font-medium text-white" role="status" title={label}>
        <span className={`inline-block size-2.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        {open && label}
      </p>
      {open && (
        <div className="mt-1.5 space-y-1">
          {data?.databaseType && (
            <p data-testid="status-db">
              {data.databaseType}
              {data.databaseName ? ` · ${data.databaseName}` : ''}
            </p>
          )}
          {used != null && (
            <div data-testid="status-storage">
              <p>Storage used: <span className="font-semibold text-white">{formatBytes(used)}</span></p>
              {planBytes != null && (
                <>
                  <p data-testid="status-total">Total storage: <span className="font-semibold text-white">{formatBytes(planBytes)}</span></p>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-white/15" role="img" aria-label={`${pct?.toFixed(1)}% of total storage used`}>
                    <div className="h-full bg-emerald-400" style={{ width: `${pct}%` }} />
                  </div>
                </>
              )}
            </div>
          )}
          {data && data.storageUsedBytes === null && <p>Storage: not available</p>}
          {neon && <AllowanceRows neon={neon} />}
          <p className="text-navy-400" data-testid="status-checked">
            {when ? `Checked ${formatDateTime(when)}` : state === 'unavailable' ? 'No successful check yet' : ''}
          </p>
          {state === 'unavailable' && (
            <button type="button" className="underline" onClick={() => void check()}>
              Retry
            </button>
          )}
        </div>
      )}
    </section>
  );
}
