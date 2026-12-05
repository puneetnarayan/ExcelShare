import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useUnsavedGuard } from '../editor/use-unsaved-guard';
import { ConfigPanel } from './ConfigPanel';
import { SheetController, type EngineApi, type Mode, type SaveState, type SelectionInfo } from './controller';
import type { LoadedDocument } from './adapter';

export interface SheetEngineProps {
  mode: Mode;
  docs: LoadedDocument[];
  api: EngineApi;
  /** Vendor mode: answered-cell versions per sheet, for conflict detection. */
  vendorVersions?: Record<string, Map<string, number>>;
  readOnly?: boolean;
  /** Called when the user must reload (conflict). */
  onReload: () => void;
  onController?: (c: SheetController | null) => void;
}

const PANEL_KEY = 'bhq.settingsPanelOpen';
/** The panel starts closed; once the user opens it, that choice is remembered for the rest of the browser session. */
function readPanelPref(): boolean {
  try {
    return sessionStorage.getItem(PANEL_KEY) === '1';
  } catch {
    return false;
  }
}

const PHASE_TEXT: Record<SaveState['phase'], string> = {
  idle: 'Ready',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'All changes saved',
  error: 'Not saved',
  conflict: 'Reload needed',
  readonly: 'Read only',
};
const PHASE_STYLE: Record<SaveState['phase'], string> = {
  idle: 'bg-navy-100 text-navy-700',
  dirty: 'bg-amber-100 text-amber-900',
  saving: 'bg-blue-100 text-blue-900',
  saved: 'bg-emerald-100 text-emerald-900',
  error: 'bg-red-100 text-red-900',
  conflict: 'bg-red-100 text-red-900',
  readonly: 'bg-navy-100 text-navy-700',
};

export default function SheetEngine({ mode, docs, api, vendorVersions, readOnly, onReload, onController }: SheetEngineProps) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<SheetController | null>(null);
  const [state, setState] = useState<SaveState>({ phase: readOnly ? 'readonly' : 'idle' });
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [panelOpen, setPanelOpen] = useState(readPanelPref);
  const togglePanel = () =>
    setPanelOpen((open) => {
      try {
        sessionStorage.setItem(PANEL_KEY, open ? '0' : '1');
      } catch {
        /* private mode: the preference just is not remembered */
      }
      return !open;
    });
  const [panelController, setPanelController] = useState<SheetController | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useUnsavedGuard(['dirty', 'saving', 'error', 'conflict'].includes(state.phase));

  useEffect(() => {
    if (!host.current) return;
    const c = new SheetController({
      container: host.current,
      mode,
      api,
      onState: setState,
      onSelection: setSelection,
      onNotice: (m) => setNotice(m),
    });
    controller.current = c;
    let cancelled = false;
    c.init(readOnly ? docs.map((d) => ({ ...d, readOnly: true })) : docs)
      .then(() => {
        if (cancelled) return;
        if (vendorVersions) for (const [id, v] of Object.entries(vendorVersions)) c.setVendorVersions(id, v);
        setPanelController(c);
        setReady(true);
        if (import.meta.env.DEV) (window as unknown as { __sheet?: SheetController }).__sheet = c; // test/debug handle, development builds only
        onController?.(c);
      })
      .catch((e: unknown) => !cancelled && setLoadError(e instanceof Error ? e.message : 'The spreadsheet could not be started.'));
    return () => {
      cancelled = true;
      onController?.(null);
      // Univer unmounts its own React roots on dispose; doing that while React is rendering is unsafe, so defer it.
      setTimeout(() => c.destroy(), 0);
      controller.current = null;
    };
    // The editor is created once per mount; the page remounts it (key) to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="sheet-engine" data-mode={mode} data-ready={ready}>
      <div className="flex flex-wrap items-center gap-3 border-b border-navy-100 bg-white px-3 py-2">
        <span data-testid="save-state" data-phase={state.phase} role="status" className={`rounded-full px-2.5 py-1 text-xs font-medium ${PHASE_STYLE[state.phase]}`}>
          {PHASE_TEXT[state.phase]}
          {state.phase === 'saved' && state.savedAt ? ` · ${state.savedAt.toLocaleTimeString()}` : ''}
        </span>
        {mode === 'admin' && <span className="text-xs text-navy-500">Changes are saved automatically a moment after you stop typing.</span>}
        {mode === 'vendor' && !readOnly && <span className="text-xs text-navy-500">Only the open cells can be edited. Your answers are saved automatically.</span>}
        <div className="ml-auto flex gap-2">
          {mode === 'admin' && !readOnly && (
            <Button data-testid="settings-toggle" variant="secondary" aria-expanded={panelOpen} aria-controls="settings-panel" onClick={togglePanel} title="Vendor permissions and validation for the selection">
              <span aria-hidden="true">⚙ </span>Settings
            </Button>
          )}
          {!readOnly && (
            <Button data-testid="save-now" variant="secondary" disabled={state.phase === 'saved' || state.phase === 'saving' || state.phase === 'conflict'} onClick={() => void controller.current?.flush()}>
              Save now
            </Button>
          )}
        </div>
      </div>
      {(state.phase === 'error' || state.phase === 'conflict') && (
        <div role="alert" data-testid="save-error" className="flex flex-wrap items-center gap-3 border-b border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>{state.message}</span>
          {state.phase === 'conflict' ? (
            <Button variant="secondary" onClick={onReload}>Reload worksheet</Button>
          ) : (
            <Button variant="secondary" onClick={() => void controller.current?.flush()}>Retry</Button>
          )}
        </div>
      )}
      {loadError && <p role="alert" className="p-4 text-sm text-red-800">{loadError}</p>}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {!ready && !loadError && <p className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 text-sm text-navy-600">Opening spreadsheet…</p>}
          <div ref={host} data-testid="univer-host" className="absolute inset-0" />
          {notice && (
            // An overlay, not a banner: a banner would push the grid down and move the column headers under the pointer.
            <div role="status" data-testid="engine-notice" className="pointer-events-none absolute bottom-3 left-1/2 z-20 max-w-[90%] -translate-x-1/2 rounded-md bg-navy-900/90 px-3 py-2 text-sm text-white shadow-lg">
              {notice}
            </div>
          )}
        </div>
        {mode === 'admin' && !readOnly && (
          <aside
            id="settings-panel"
            data-testid="config-aside"
            data-open={panelOpen}
            aria-hidden={!panelOpen}
            className={`shrink-0 overflow-hidden bg-white transition-[width] duration-150 ease-out ${panelOpen ? 'w-80 border-l border-navy-100' : 'w-0'}`}
          >
            {panelOpen && (
              <div className="flex h-full w-80 flex-col">
                <div className="flex items-center justify-between border-b border-navy-100 px-4 py-2">
                  <span className="text-sm font-semibold text-navy-900">Settings</span>
                  <button type="button" data-testid="settings-close" aria-label="Close settings" className="rounded px-2 py-0.5 text-lg leading-none text-navy-600 hover:bg-navy-50" onClick={togglePanel}>
                    ×
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {panelController && ready ? <ConfigPanel controller={panelController} selection={selection} onNotice={setNotice} /> : <p className="p-4 text-sm text-navy-500">Loading…</p>}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
