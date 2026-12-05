import { useEffect, useRef } from 'react';
import { vendorApi } from '@/live/vendor-api';

/** Real interaction within this window counts as "working". */
const ACTIVE_WINDOW_MS = 120_000;

const newTabId = () => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * Tells the server this vendor has the workbook open (heartbeat every ~30 s) so the Admin gets
 * "opened / closed" e-mails and an accurate working duration. Rules:
 *  - one random id per page load (NOT persisted: a duplicated tab must not share an id);
 *  - `active` is true only when the tab is visible AND the vendor used keyboard/mouse/touch in the
 *    last 2 minutes, so a forgotten open tab does not count as working time;
 *  - the end signal is sent with keepalive on pagehide/unmount; if the browser is killed the server
 *    times the visit out from the last heartbeat;
 *  - failures are silent and never interrupt the vendor; the next heartbeat simply tries again.
 * Pass `enabled=false` for the Admin's own view of a vendor workbook (it is never tracked).
 */
export function useWorkbookActivity(workbookId: string, enabled: boolean) {
  const lastInteraction = useRef(0);
  useEffect(() => {
    if (!enabled || !workbookId) return;
    const clientId = newTabId();
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    lastInteraction.current = Date.now();
    const isActive = () => document.visibilityState === 'visible' && Date.now() - lastInteraction.current < ACTIVE_WINDOW_MS;

    const beat = () => {
      if (stopped) return;
      vendorApi.activityHeartbeat(workbookId, clientId, isActive()).catch(() => undefined);
    };
    const touch = () => {
      lastInteraction.current = Date.now();
    };
    const end = () => {
      if (stopped) return;
      vendorApi.activityEnd(workbookId, clientId).catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') beat();
    };

    vendorApi
      .activityStart(workbookId, clientId)
      .then((r) => {
        if (stopped || !r.tracked) return;
        timer = setInterval(beat, Math.max(10, r.heartbeatSeconds) * 1000);
      })
      .catch(() => undefined);

    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', end);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', end);
      if (timer) clearInterval(timer);
      end();
      stopped = true;
    };
  }, [workbookId, enabled]);
}
