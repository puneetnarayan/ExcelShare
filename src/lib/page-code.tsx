import { useEffect, useState, type ComponentType } from 'react';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';

/** A component whose code is downloaded the first time it is shown. */
export type PageCode<P> = ComponentType<P> & { /** Starts the download now (it is only ever downloaded once). */ start(): void };

/**
 * Used instead of React's lazy + Suspense, for two reasons: Suspense keeps its "loading" message on screen for at least 0.3 s even when
 * the code is already there, and a failed download (offline, or the app was updated while this tab was open) would leave an empty page.
 */
export function pageCode<P extends object>(load: () => Promise<ComponentType<P>>, label = 'Loading page'): PageCode<P> {
  let loaded: ComponentType<P> | null = null;
  let running: Promise<ComponentType<P>> | null = null;
  const fetchCode = () =>
    (running ??= load().then(
      (c) => (loaded = c),
      (e: unknown) => {
        running = null; // the next attempt asks again
        // The browser may have kept a "not found" answer from the moment a new version went online: ask once more past its memory.
        const url = /https?:\/\/\S+\/assets\/\S+/.exec(e instanceof Error ? e.message : '')?.[0];
        if (url) void fetch(url, { cache: 'reload' }).catch(() => undefined);
        throw e;
      },
    ));

  function Page(props: P) {
    const [Code, setCode] = useState<ComponentType<P> | null>(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Code || failed) return;
      let shown = true;
      fetchCode().then(
        (c) => shown && setCode(() => c),
        () => shown && setFailed(true),
      );
      return () => {
        shown = false;
      };
    }, [Code, failed]);
    if (Code) return <Code {...props} />;
    if (failed) return <PageCodeError onRetry={() => setFailed(false)} />;
    return <Spinner label={label} />;
  }
  return Object.assign(Page, { start: () => void fetchCode().catch(() => undefined) });
}

function PageCodeError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" data-testid="page-code-error" className="m-3 flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      <span>This page could not be loaded. Check your connection, or reload if the app was updated while this tab was open.</span>
      <Button size="sm" variant="secondary" icon={false} onClick={onRetry}>
        Try again
      </Button>
      <Button size="sm" variant="secondary" icon={false} onClick={() => window.location.reload()}>
        Reload page
      </Button>
    </div>
  );
}
