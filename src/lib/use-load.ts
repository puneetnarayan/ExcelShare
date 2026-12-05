import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 422 && Array.isArray(e.details)) {
      return (e.details as { path: string; message: string }[]).map((d) => (d.path ? `${d.path}: ${d.message}` : d.message)).join('; ');
    }
    return e.message;
  }
  return 'Something went wrong. Please try again.';
}

/** Loads data from the API and exposes loading/error state plus a reload(). */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Starting a request is a legitimate synchronisation with an external system.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    load()
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => !cancelled && setError(errorMessage(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // `load` is re-created every render by design; the caller's `deps` decide when to refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { data, error, loading, reload: () => setTick((n) => n + 1), /** Drops the loaded data (frees memory once something else owns a copy). */ clear: () => setData(null) };
}
