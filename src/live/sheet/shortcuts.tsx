import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useClickAway } from '@/lib/use-click-away';

export interface Shortcut {
  keys: string;
  does: string;
}

/** Shift+Alt shortcuts are shown in their own colour so they stand out from the Excel-style ones. */
export const SHIFT_ALT_SHORTCUTS: Shortcut[] = [
  { keys: 'Shift+Alt+F', does: 'Search the whole app' },
  { keys: 'Shift+Alt+C', does: 'Compact / Uncompact the view' },
];

export const SHORTCUT_GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: 'Move',
    items: [
      { keys: 'Ctrl+Home', does: 'Go to A1' },
      { keys: 'Ctrl+End', does: 'Go to the last used cell' },
      { keys: 'Ctrl+Arrow', does: 'Jump to the edge of the data' },
      { keys: 'Ctrl+Backspace', does: 'Scroll back to the active cell' },
      { keys: 'Ctrl+G or F5', does: 'Go to a cell (type e.g. C12)' },
      { keys: 'Alt+PageDown / PageUp', does: 'One screen right / left' },
      { keys: 'Ctrl+PageDown / PageUp', does: 'Next / previous worksheet' },
      { keys: 'Ctrl+Alt+PageDown / PageUp', does: 'Next / previous worksheet (if the browser keeps Ctrl+PageUp/Down)' },
    ],
  },
  {
    title: 'Select',
    items: [
      { keys: 'Ctrl+Shift+Arrow', does: 'Extend the selection to the edge of the data' },
      { keys: 'Ctrl+Shift+Home / End', does: 'Extend the selection to A1 / the last cell' },
      { keys: 'Ctrl+Space', does: 'Select the column' },
      { keys: 'Shift+Space', does: 'Select the row' },
      { keys: 'Ctrl+A', does: 'Select the whole sheet' },
    ],
  },
  {
    title: 'Edit',
    items: [
      { keys: 'F2', does: 'Edit the cell' },
      { keys: 'Ctrl+Z / Ctrl+Y', does: 'Undo / redo' },
      { keys: 'Ctrl+C / X / V', does: 'Copy / cut / paste' },
      { keys: 'Ctrl+D / Ctrl+R', does: 'Fill down / right' },
      { keys: 'Delete', does: 'Clear the selected cells' },
    ],
  },
  {
    title: 'Format (Admin only)',
    items: [
      { keys: 'Ctrl+B / I / U', does: 'Bold / italic / underline' },
      { keys: 'Ctrl+Shift+X or Ctrl+5', does: 'Strikethrough' },
      { keys: 'Ctrl+Enter / Alt+Enter', does: 'Fill the selection / line break in a cell' },
    ],
  },
  {
    title: 'App',
    items: [
      { keys: 'Ctrl+F', does: 'Find in this workbook' },
      { keys: 'Ctrl+S', does: 'Save now' },
      { keys: '/', does: 'Go to the search box' },
      { keys: 'Shift+F10', does: 'Open the right-click menu' },
    ],
  },
];

const KEY = 'rounded border border-navy-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-navy-800';
const KEY_SA = 'rounded border border-purple-300 bg-purple-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-purple-900';

export function ShortcutsButton({ disabled }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  useClickAway(open, (t) => !!t.closest('[data-testid="shortcuts-panel"],[data-testid="shortcuts-toggle"]'), () => setOpen(false));
  return (
    <div className="relative">
      <Button data-testid="shortcuts-toggle" size="sm" variant="secondary" aria-expanded={open} aria-haspopup="true" disabled={disabled} onClick={() => setOpen((o) => !o)} title="Keyboard shortcuts available here">
        <span aria-hidden="true">⌨ </span>Shortcuts
      </Button>
      {open && (
        <div role="dialog" aria-label="Keyboard shortcuts" data-testid="shortcuts-panel" className="absolute right-0 top-8 z-40 max-h-[75vh] w-[26rem] overflow-y-auto rounded-md border border-navy-200 bg-white p-3 text-xs shadow-lg">
          <div className="mb-3 rounded-md bg-purple-50 p-2">
            <h3 className="mb-1 font-semibold text-purple-900">Shift + Alt shortcuts</h3>
            <ul className="space-y-1">
              {SHIFT_ALT_SHORTCUTS.map((s) => (
                <li key={s.keys} className="flex items-center justify-between gap-3">
                  <span className="text-navy-700">{s.does}</span>
                  <kbd className={KEY_SA}>{s.keys}</kbd>
                </li>
              ))}
            </ul>
          </div>
          {SHORTCUT_GROUPS.map((g) => (
            <div key={g.title} className="mb-2">
              <h3 className="mb-1 font-semibold text-navy-900">{g.title}</h3>
              <ul className="space-y-1">
                {g.items.map((s) => (
                  <li key={s.keys} className="flex items-center justify-between gap-3">
                    <span className="text-navy-700">{s.does}</span>
                    <kbd className={KEY}>{s.keys}</kbd>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="border-t border-navy-100 pt-2 text-[11px] text-navy-500">Keys that need a cell edit are ignored while you are typing in a cell. Ctrl+Alt+PageUp/Down is the fallback when your browser keeps Ctrl+PageUp/Down for its own tabs.</p>
        </div>
      )}
    </div>
  );
}
