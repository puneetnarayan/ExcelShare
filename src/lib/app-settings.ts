import { useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS, withDefaults, type AppSettings } from '@shared/schemas/settings';
import { api } from './api';

/** App-wide settings (colours, Admin wording, date format): one shared copy, read once per page load and after a save. */
let current: AppSettings = DEFAULT_SETTINGS;
let loaded = false;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (s: AppSettings) => {
  current = s;
  if (typeof document !== 'undefined') document.documentElement.dataset.blink = s.fastBlink ? 'fast' : 'normal';
  loaded = true;
  listeners.forEach((l) => l());
};

export function refreshSettings(): Promise<void> {
  inflight ??= api
    .get<{ settings: unknown }>('/api/vendor/settings')
    .then((r) => publish(withDefaults(r.settings)))
    .catch(() => {
      /* keep the defaults; the next page load tries again */
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
/** Used by the Config page right after a successful save. */
export const setSettingsLocally = (s: AppSettings) => publish(s);

export function useAppSettings(): AppSettings {
  const value = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
  useEffect(() => {
    if (!loaded) void refreshSettings();
  }, []);
  return value;
}

/** For code that is not a component (document loaders): the settings once they have been read. */
export async function ensureSettings(): Promise<AppSettings> {
  if (!loaded) await refreshSettings();
  return current;
}
