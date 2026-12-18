import { useEffect, useRef } from 'react';

/** Standard behaviour of every window/pop-up that confirms a finished action: it closes by itself two seconds after `finished` turns true. */
export const AUTO_CLOSE_MS = 2000;
export function useAutoClose(finished: boolean, onClose: () => void, ms = AUTO_CLOSE_MS): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!finished) return;
    const t = window.setTimeout(() => closeRef.current(), ms);
    return () => window.clearTimeout(t);
  }, [finished, ms]);
}
