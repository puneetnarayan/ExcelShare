import { useEffect, useRef } from 'react';

/**
 * Closes a dropdown when the user clicks / taps / presses anywhere outside it, or presses Escape.
 * Listens in the CAPTURE phase on the document: the spreadsheet canvas stops pointer events from bubbling, so an
 * ordinary bubbling listener never hears a click on the grid.
 */
export function useClickAway(active: boolean, isInside: (target: Element) => boolean, onAway: () => void): void {
  const inside = useRef(isInside);
  const away = useRef(onAway);
  useEffect(() => {
    inside.current = isInside;
    away.current = onAway;
  });
  useEffect(() => {
    if (!active) return;
    const press = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && inside.current(t)) return;
      away.current();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && away.current();
    const events = ['pointerdown', 'mousedown', 'touchstart'] as const;
    for (const ev of events) document.addEventListener(ev, press, true);
    document.addEventListener('keydown', esc);
    return () => {
      for (const ev of events) document.removeEventListener(ev, press, true);
      document.removeEventListener('keydown', esc);
    };
  }, [active]);
}
