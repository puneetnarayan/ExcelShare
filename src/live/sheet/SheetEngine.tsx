import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useClickAway } from '@/lib/use-click-away';
import { formatDateTime } from '@shared/format-datetime';
import { Button } from '@/components/ui/Button';
import { markEvent, recordLoad, resetStages, secondsSincePress, stageReport } from '@/lib/load-timer';
import { useAuth } from '@/auth/AuthContext';
import { useUnsavedGuard } from '../editor/use-unsaved-guard';
import { ConfigPanel } from './ConfigPanel';
import { ShortcutsButton } from './shortcuts';
import { SheetController, type ControllerOptions, type EngineApi, type Mode, type SaveState, type SelectionInfo, type SheetLoading } from './controller';
import type { LaterSheet } from './opening';
import type { LoadedDocument } from './adapter';

markEvent('page code'); // the workbook page's own code has arrived (for the load-time log)

export interface SheetEngineProps {
  mode: Mode;
  /** The worksheets loaded so far, the first tab first. */
  docs: LoadedDocument[];
  /** Worksheets that are loaded when their tab is opened (through `api.loadSheet`), and the order of all tabs. */
  later?: LaterSheet[];
  order?: string[];
  api: EngineApi;
  /** Vendor mode: answered-cell versions per sheet, for conflict detection. */
  vendorVersions?: Record<string, Map<string, number>>;
  readOnly?: boolean;
  /** Show worksheet tabs in read-only vendor mode (comparison view). */
  sheetBar?: boolean;
  /** Vendor mode: the Admin is viewing a vendor's workbook. */
  adminView?: boolean;
  reviewCells?: ControllerOptions['reviewCells'];
  /** Extra namespace for the local cache, e.g. the vendor workbook id. Drafts are keyed by mode, user and this. */
  cacheKey?: string;
  /** Called when the user must reload (conflict). */
  onReload: () => void;
  /** Admin: rows, columns or worksheets of a vendor's workbook changed; load it again on worksheet `open` (default: onReload). */
  onStructure?: (open?: string, recalculate?: boolean) => void;
  onController?: (c: SheetController | null) => void;
  /** Called once the workbook is displayed, with the seconds since the link was pressed. */
  /** Shown in the Admin's opening-times list: department, package, vendor and workbook name. */
  loadLabel?: string;
  onLoaded?: (seconds: number, tint: { view: 'admin' | 'vendor'; tints: 'on' | 'off' }) => void;
  /** Placed first in the toolbar row (the page's menu button). */
  toolbarLeading?: ReactNode;
  /** Buttons shown right after Save in the toolbar (e.g. the vendor's Submit / E-mail actions). */
  toolbarActions?: ReactNode;
  /** Label of the explicit save button (vendors: "Save draft"). */
  saveLabel?: string;
}

const PASTELS: [string, string][] = [
  ['Yellow', '#fef9c3'],
  ['Green', '#dcfce7'],
  ['Blue', '#dbeafe'],
  ['Pink', '#fce7f3'],
  ['Orange', '#ffedd5'],
  ['Purple', '#ede9fe'],
  ['Teal', '#ccfbf1'],
  ['Grey', '#f1f5f9'],
];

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
  dirty: 'Saving locally…',
  local: 'Saved on this device · syncing soon',
  saving: 'Syncing…',
  saved: 'All changes saved',
  error: 'Sync failed',
  conflict: 'Reload needed',
  readonly: 'Read only',
};
const PHASE_STYLE: Record<SaveState['phase'], string> = {
  idle: 'bg-navy-100 text-navy-700',
  dirty: 'bg-amber-100 text-amber-900',
  local: 'bg-sky-100 text-sky-900',
  saving: 'bg-blue-100 text-blue-900',
  saved: 'bg-emerald-100 text-emerald-900',
  error: 'bg-red-100 text-red-900',
  conflict: 'bg-red-100 text-red-900',
  readonly: 'bg-navy-100 text-navy-700',
};

export default function SheetEngine({ mode, docs, later, order, api, vendorVersions, readOnly, sheetBar, adminView, reviewCells, cacheKey, onReload, onStructure, onController, onLoaded, loadLabel, toolbarLeading, toolbarActions, saveLabel = 'Save now' }: SheetEngineProps) {
  const { state: auth } = useAuth();
  const userId = auth.status === 'authenticated' ? auth.user.id : undefined;
  const [stale, setStale] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const controller = useRef<SheetController | null>(null);
  const onReloadRef = useRef(onReload);
  const onStructureRef = useRef(onStructure);
  useEffect(() => {
    onStructureRef.current = onStructure;
    onReloadRef.current = onReload;
  });
  const [state, setState] = useState<SaveState>({ phase: readOnly ? 'readonly' : 'idle' });
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [sheetLoading, setSheetLoading] = useState<SheetLoading | null>(null);
  // Admin only: how long it took from pressing the link to seeing the workbook.
  const [loadedIn, setLoadedIn] = useState<number | null>(null);
  // Univer's ribbon (Start / Insert / Formulas / Data / View and its tools) lives in one dropdown, opened from the toolbar row.
  const [toolsOpen, setToolsOpen] = useState(false);
  const [freezeOpen, setFreezeOpen] = useState(false);
  // Index: the list of the workbook's worksheets; a click opens that worksheet.
  // Freeze opens as soon as the pointer is over it and closes shortly after the pointer leaves it and its menu.
  const freezeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const freezeHover = (on: boolean) => {
    clearTimeout(freezeTimer.current);
    if (on) setFreezeOpen(true);
    else freezeTimer.current = setTimeout(() => setFreezeOpen(false), 200);
  };
  const [colourOpen, setColourOpen] = useState(false);
  // Compact view is the default everywhere; the button then reads "Uncompact".
  const [compact, setCompact] = useState(true);
  // Width (px) of the columns after the frozen ones: one value per signed-in user, remembered on this device.
  const widthKey = userId ? `bhq.laterColumnWidth.${userId}` : null;
  const [laterWidth, setLaterWidth] = useState<string>(() => {
    try {
      return (widthKey && localStorage.getItem(widthKey)) || '';
    } catch {
      return '';
    }
  });
  const [showChanges, setShowChanges] = useState(true);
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

  // Changes already written to this device ("local") survive closing the tab; only the other states warn.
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
      onSheetLoading: setSheetLoading,
      ...(userId ? { userId, cachePrefix: `${mode}:${userId}${cacheKey ? `:${cacheKey}` : ''}` } : {}),
      onStale: setStale,
      onStructureChanged: (open, recalculate) => (onStructureRef.current ? onStructureRef.current(open, recalculate) : onReloadRef.current()),
      ...(sheetBar ? { sheetBar } : {}),
      ...(adminView ? { adminView } : {}),
      ...(reviewCells ? { reviewCells } : {}),
      // Development builds only: lets the browser tests shorten the timers.
      ...(import.meta.env.DEV ? { sync: (window as unknown as { __BHQ_SYNC?: Record<string, number> }).__BHQ_SYNC } : {}),
    });
    controller.current = c;
    let cancelled = false;
    resetStages();
    c.init(readOnly ? docs.map((d) => ({ ...d, readOnly: true })) : docs, vendorVersions, later, order)
      .then(() => {
        if (cancelled) return;
        const stored = Number(laterWidth);
        if (stored > 0) c.setLaterColumnWidth(stored, { apply: false });
        c.setCompact(true, { silent: true });
        setPanelController(c);
        const started = secondsSincePress(); // the editor has started; the grid itself is drawn a little later
        const stages = stageReport(); // taken now, so the later refresh does not count the waiting time as "display"
        const detail = (painted: number) => {
          const t = c.tintStats();
          const l = c.loadTimes();
          return `${stages} · cells ${docs.reduce((n, d) => n + d.cells.length, 0)} · ${c.tintMode().view} view, tints ${c.tintMode().tints.toUpperCase()} · editor started ${started.toFixed(1)} s · grid painted ${painted.toFixed(1)} s${l.steady !== null ? ` · ready ${l.steady.toFixed(1)} s` : ''} · row fit ${l.fitPasses} passes, ${(l.fitTotalMs / 1000).toFixed(1)} s (longest ${(l.fitMaxMs / 1000).toFixed(1)} s) · fit parts: auto ${(l.fitParts.auto / 1000).toFixed(1)} s, merged ${(l.fitParts.merged / 1000).toFixed(1)} s, tighten ${(l.fitParts.tighten / 1000).toFixed(1)} s, rows fitted ${l.fitParts.rows} of ${l.fitParts.sheetRows} · compact: ${l.fitParts.changes} changes, read ${(l.fitParts.readMs / 1000).toFixed(1)} s, set ${(l.fitParts.setMs / 1000).toFixed(1)} s, rows shortened ${l.fitParts.shortened}${t ? ` · tints: ${t.cells} cells in ${t.rects} rectangles, drawn in ${t.ms} ms` : ''}`;
        };
        setReady(true);
        // "Loaded in" is the time until the grid is really drawn (Univer reports it), not until the editor started.
        let painted = started;
        void c.whenStage(2, 30_000).then((drawn) => {
          if (cancelled) return;
          painted = drawn ? (c.loadTimes().rendered ?? secondsSincePress()) : secondsSincePress();
          setLoadedIn(painted);
          onLoaded?.(painted, c.tintMode());
        });
        // The tints are drawn a moment after the sheet is shown; the line is kept (Admin: Activity log page) once the grid is ready.
        void c.whenStage(3, 20_000).then(() => {
          setTimeout(() => {
            if (cancelled) return;
            if (auth.status === 'authenticated' && auth.user.role === 'ADMIN') recordLoad({ at: new Date().toISOString(), page: window.location.pathname, took: painted, detail: detail(painted), ...(loadLabel ? { label: loadLabel } : {}) });
          }, 2500);
        });
        if (import.meta.env.DEV) (window as unknown as { __sheet?: SheetController }).__sheet = c; // test/debug handle, development builds only
        onController?.(c);
      })
      .catch((e: unknown) => !cancelled && setLoadError(e instanceof Error ? e.message : 'The spreadsheet could not be started.'));
    return () => {
      cancelled = true;
      onController?.(null);
      // Univer unmounts its own React roots on dispose; doing that while React is rendering is unsafe, so defer it.
      // It first tries to send anything still pending (the change is on this device either way).
      setTimeout(() => void c.destroyAfterSync(), 0);
      controller.current = null;
    };
    // The editor is created once per mount; the page remounts it (key) to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    panelController?.setSelectionReporting(panelOpen);
  }, [panelController, panelOpen]);

  // Clicking anywhere else (grid, toolbar, page) closes the dropdowns; the ribbon's own pop-ups are not "elsewhere".
  useClickAway(
    toolsOpen,
    (t) => !!t.closest("header[data-u-comp='headerbar'],[data-testid='tools-toggle']") || !root.current?.contains(t),
    () => setToolsOpen(false),
  );
  useClickAway(
    freezeOpen || colourOpen,
    (t) => !!t.closest('[data-testid="freeze-menu"],[data-testid="freeze-toggle"],[data-testid="colour-menu"],[data-testid="colour-toggle"]'),
    () => {
      setFreezeOpen(false);
      setColourOpen(false);
    },
  );

  // Alt+Shift+C toggles Compact / Uncompact (works wherever the focus is on the page).
  const compactRef = useRef(compact);
  useEffect(() => {
    compactRef.current = compact;
  }, [compact]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!ready || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.code !== 'KeyC') return;
      e.preventDefault();
      e.stopPropagation();
      const next = !compactRef.current;
      setCompact(next);
      controller.current?.setCompact(next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [ready]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col" data-testid="sheet-engine" data-mode={mode} data-ready={ready}>
      <div className="flex flex-wrap items-center gap-1 border-b border-navy-100 bg-white px-1.5 py-0.5">
        {toolbarLeading}
        <FilterBox ready={ready} onFilter={(t) => controller.current?.setRowFilter(t) ?? 0} />
        <span data-testid="save-state" data-phase={state.phase} role="status" className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${PHASE_STYLE[state.phase]} ${['dirty', 'local', 'saving'].includes(state.phase) ? 'heartbeat' : ''}`}>
          {PHASE_TEXT[state.phase]}
          {state.phase === 'saved' && state.savedAt ? ` · ${formatDateTime(state.savedAt)}` : ''}
        </span>
        <div className="ml-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1">
          <Button data-testid="tools-toggle" size="sm" variant="secondary" aria-expanded={toolsOpen} onMouseEnter={() => ready && setToolsOpen(true)} onClick={() => setToolsOpen((o) => !o)} disabled={!ready} title="Formatting, insert, formulas, data and view tools">
            Tools <span aria-hidden="true">{toolsOpen ? '▴' : '▾'}</span>
          </Button>
          {mode === 'admin' && !readOnly && (
            <div className="relative" onMouseEnter={() => ready && freezeHover(true)} onMouseLeave={() => freezeHover(false)}>
              <Button data-testid="freeze-toggle" size="sm" variant="secondary" aria-expanded={freezeOpen} aria-haspopup="true" disabled={!ready} onClick={() => setFreezeOpen((o) => !o)} title="Freeze rows and columns at the selection">
                <span aria-hidden="true">❄ </span>Freeze <span aria-hidden="true">▾</span>
              </Button>
              {freezeOpen && (
                <div role="menu" data-testid="freeze-menu" className="absolute right-0 top-8 z-40 w-56 rounded-md border border-navy-200 bg-white py-1 text-sm shadow-lg">
                  {(
                    [
                      ['row', 'Freeze up to selected row'],
                      ['column', 'Freeze up to selected column'],
                      ['cell', 'Freeze up to selected cell (row + column)'],
                      ['selrows', 'Freeze selected row(s)'],
                      ['selcolumns', 'Freeze selected column(s)'],
                      ['unselrows', 'Unfreeze selected row(s)'],
                      ['unselcolumns', 'Unfreeze selected column(s)'],
                      ['unrows', 'Unfreeze all rows'],
                      ['uncolumns', 'Unfreeze all columns'],
                      ['none', 'Unfreeze all'],
                    ] as const
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      role="menuitem"
                      data-testid={`freeze-${kind}`}
                      className="block w-full px-3 py-1.5 text-left text-navy-800 hover:bg-orange-100"
                      onClick={() => {
                        controller.current?.freezeTo(kind);
                        setFreezeOpen(false);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {mode === 'admin' && !readOnly && (
            <div className="relative">
              <Button data-testid="colour-toggle" size="sm" variant="secondary" aria-expanded={colourOpen} aria-haspopup="true" disabled={!ready} onClick={() => setColourOpen((o) => !o)} title="Colour the selected cells, rows or columns (column names are not coloured)">
                <span aria-hidden="true">🎨 </span>Colour <span aria-hidden="true">▾</span>
              </Button>
              {colourOpen && (
                <div role="menu" data-testid="colour-menu" className="absolute right-0 top-8 z-40 w-48 rounded-md border border-navy-200 bg-white p-2 text-sm shadow-lg">
                  <div className="grid grid-cols-4 gap-1.5">
                    {PASTELS.map(([name, hex]) => (
                      <button
                        key={hex}
                        type="button"
                        role="menuitem"
                        title={name}
                        aria-label={`Fill ${name}`}
                        data-testid={`colour-${name.toLowerCase()}`}
                        className="h-7 rounded border border-navy-200"
                        style={{ backgroundColor: hex }}
                        onClick={() => {
                          controller.current?.fillSelection(hex);
                          setColourOpen(false);
                        }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="colour-clear"
                    className="mt-2 block w-full rounded px-2 py-1 text-left text-navy-800 hover:bg-orange-100"
                    onClick={() => {
                      controller.current?.fillSelection(null);
                      setColourOpen(false);
                    }}
                  >
                    Clear colour and change tint
                  </button>
                </div>
              )}
            </div>
          )}
          {mode === 'admin' && (
            <Button
              data-testid="changes-toggle"
              size="sm"
              variant={showChanges ? 'primary' : 'secondary'}
              aria-pressed={showChanges}
              disabled={!ready}
              onClick={() => {
                const next = !showChanges;
                setShowChanges(next);
                controller.current?.setShowChanges(next);
              }}
              title="Show or hide the highlighted changed cells (yellow: changed in the master after allotment; tinted: edited cells). Display only."
            >
              {showChanges ? 'Changes: shown' : 'Changes: hidden'}
            </Button>
          )}
          {auth.status === 'authenticated' && auth.user.role === 'ADMIN' && loadedIn !== null && (
            <span data-testid="load-time" className="whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-navy-900 ring-1 ring-orange-300" title="Time from pressing the link to the workbook being displayed">
              ⏱ Loaded in {loadedIn.toFixed(1)} s
            </span>
          )}
          <Button
            data-testid="compact-toggle"
            size="sm"
            variant={compact ? 'primary' : 'secondary'}
            aria-pressed={compact}
            disabled={!ready}
            onClick={() => {
              const next = !compact;
              setCompact(next);
              controller.current?.setCompact(next);
            }}
            title={compact ? 'Uncompact (Shift+Alt+C): back to the original column widths (display only)' : 'Compact: narrower columns to see more on the screen (display only). Row heights always fit the content.'}
          >
            <span aria-hidden="true">↕ </span>{compact ? 'Uncompact' : 'Compact'}
          </Button>
          <label className="flex items-center gap-1 whitespace-nowrap text-xs text-navy-700" title="Width in pixels of every column after the frozen columns. Remembered for you; display only, nothing is saved in the workbook. Empty = automatic.">
            Col width
            <input
              type="number"
              inputMode="numeric"
              min={40}
              max={800}
              step={10}
              data-testid="later-col-width"
              aria-label="Width of the columns after the frozen columns, in pixels"
              className="h-7 w-16 rounded border border-navy-200 bg-white px-1 text-xs"
              placeholder="auto"
              disabled={!ready}
              value={laterWidth}
              onChange={(e) => setLaterWidth(e.target.value)}
              onBlur={() => {
                const n = Number(laterWidth);
                const px = laterWidth.trim() === '' || !(n > 0) ? null : n;
                if (px === null) setLaterWidth('');
                try {
                  if (widthKey) {
                    if (px === null) localStorage.removeItem(widthKey);
                    else localStorage.setItem(widthKey, String(Math.max(40, Math.min(800, Math.round(px)))));
                  }
                } catch {
                  /* private mode: just not remembered */
                }
                controller.current?.setLaterColumnWidth(px);
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <ShortcutsButton disabled={!ready} />
          <Button data-testid="search-open" icon={false} size="sm" variant="secondary" disabled={!ready} onClick={() => controller.current?.openSearch()} title="Find in this workbook (Ctrl+F)">
            <span aria-hidden="true">🔍 </span>Search
          </Button>
          {mode === 'admin' && !readOnly && (
            <Button data-testid="settings-toggle" size="sm" variant="secondary" aria-expanded={panelOpen} aria-controls="settings-panel" onClick={togglePanel} title="Vendor permissions and validation for the selection">
              <span aria-hidden="true">⚙ </span>Settings
            </Button>
          )}
          {!readOnly && (
            <Button
              data-testid="save-now"
              icon={false}
              size="sm"
              variant="secondary"
              disabled={state.phase === 'saved' || state.phase === 'saving' || state.phase === 'conflict'}
              onClick={() => void controller.current?.flush()}
            >
              {saveLabel}
            </Button>
          )}
          {toolbarActions}
        </div>
      </div>
      {(state.phase === 'error' || state.phase === 'conflict') && (
        <div role="alert" data-testid="save-error" className="flex flex-wrap items-center gap-3 border-b border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>{state.message}</span>
          {state.phase === 'conflict' ? (
            <Button variant="secondary" onClick={onReload}>Reload worksheet</Button>
          ) : (
            <Button variant="secondary" onClick={() => void controller.current?.retryNow()}>Retry now</Button>
          )}
        </div>
      )}
      {stale > 0 && (
        <div role="alert" data-testid="stale-draft" className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>Unsynced changes from an earlier session were found on this device, but the worksheet has changed on the server since, so they were not applied.</span>
          <Button
            variant="secondary"
            onClick={() => {
              void controller.current?.discardStaleDrafts();
              setStale(0);
            }}
          >
            Discard them
          </Button>
        </div>
      )}
      {loadError && <p role="alert" className="p-4 text-sm text-red-800">{loadError}</p>}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {!ready && !loadError && <p className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 text-sm text-navy-600">Opening spreadsheet…</p>}
          <div ref={host} data-testid="univer-host" data-tools={toolsOpen ? 'open' : 'closed'} className="absolute inset-0" />
          {sheetLoading && (
            // Covers the grid but not the worksheet tabs below it, so another tab can be chosen meanwhile.
            <div data-testid="sheet-loading" className="absolute inset-x-0 top-0 bottom-10 z-40 flex items-center justify-center bg-white/70 text-sm text-navy-700">
              {sheetLoading.error ? (
                <div role="alert" className="flex max-w-[90%] flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-red-800">
                  <span>
                    The worksheet &quot;{sheetLoading.name}&quot; could not be loaded. {sheetLoading.error}
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => controller.current?.retrySheet()}>
                    Try again
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setSheetLoading(null)}>
                    Close
                  </Button>
                </div>
              ) : (
                <p role="status" className="rounded-md border border-navy-200 bg-white px-4 py-3">
                  Loading worksheet &quot;{sheetLoading.name}&quot;…
                </p>
              )}
            </div>
          )}
          {notice && (
            // An overlay, not a banner: a banner would push the grid down and move the column headers under the pointer.
            <div role="status" data-testid="engine-notice" className="pointer-events-none absolute top-2 left-1/2 z-50 max-w-[90%] -translate-x-1/2 rounded-md bg-navy-900/90 px-3 py-2 text-sm text-white shadow-lg">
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
                  <button type="button" data-testid="settings-close" aria-label="Close settings" className="rounded px-2 py-0.5 text-lg leading-none text-navy-600 hover:bg-orange-100" onClick={togglePanel}>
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

/** "Filter within view for all sheets": hides the rows that do not hold the typed words, on every sheet tab. */
function FilterBox({ ready, onFilter }: { ready: boolean; onFilter: (text: string) => number }) {
  const [value, setValue] = useState('');
  const [matches, setMatches] = useState<number | null>(null);
  // The sheet on screen is filtered at once on every key; the other sheets follow, one per turn (a newer key cancels the rest).
  const apply = (v: string) => {
    setValue(v);
    setMatches(v.trim() ? onFilter(v) : (onFilter(''), null));
  };
  return (
    <div className="relative w-44 transition-[width] focus-within:w-60" data-testid="view-filter">
      <input
        type="text"
        aria-label="Filter within view for all sheets"
        data-testid="view-filter-input"
        autoComplete="off"
        spellCheck={false}
        disabled={!ready}
        placeholder="Filter within view for all sheets"
        title="Hides the rows that do not contain the words, on every sheet. Words are ANDed; use OR between words for either."
        value={value}
        onChange={(e) => apply(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') apply('');
          e.stopPropagation();
        }}
        className="h-8 w-full rounded-md border border-navy-200 bg-white px-2 pr-14 text-sm text-navy-900 outline-none placeholder:text-navy-400 focus:bg-[#fff3b0]"
      />
      {value && (
        <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-[10px] text-navy-500">
          {matches !== null && <span data-testid="view-filter-count">{matches}</span>}
          <button type="button" aria-label="Clear filter" title="Clear filter" onClick={() => apply('')} className="px-0.5 text-xs text-navy-400 hover:text-navy-700">×</button>
        </span>
      )}
    </div>
  );
}
