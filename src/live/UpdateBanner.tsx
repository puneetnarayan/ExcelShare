import { useEffect, useState } from 'react';

const BUNDLE = /\/assets\/index-[^"']+\.js/;
const CHECK_EVERY_MS = 5 * 60 * 1000;

/**
 * A tab that was opened before a new version was deployed keeps running the old code until it is reloaded (which is how
 * a new sidebar item can seem to be missing). This notices a newer build - the app's script file name changes with every
 * build - and offers a reload. It never reloads by itself: the user may be in the middle of editing.
 */
export function UpdateBanner() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const running = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src');
    if (!running) return; // dev server or an unusual page: nothing to compare with
    let stopped = false;
    const check = async () => {
      try {
        const html = await (await fetch('/index.html', { cache: 'no-store', credentials: 'same-origin' })).text();
        const latest = BUNDLE.exec(html)?.[0];
        if (!stopped && latest && latest !== running) setStale(true);
      } catch {
        /* offline: try again later */
      }
    };
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  if (!stale) return null;
  return (
    <div role="status" data-testid="update-banner" className="fixed left-1/2 top-2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900 shadow-lg">
      <span>A newer version of the app is available.</span>
      <button type="button" onClick={() => location.reload()} className="btn btn-primary h-7 px-2 text-xs">Reload</button>
    </div>
  );
}
