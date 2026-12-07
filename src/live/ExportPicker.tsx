import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';

export interface PickItem {
  id: string;
  label: string;
  detail?: string;
}

/** Choose what to export: a filterable checklist with Select all / Clear. Nothing is preselected except via `initiallyAll`. */
export function ExportPicker({
  title,
  noun,
  items,
  busy,
  onExport,
  onClose,
}: {
  title: string;
  noun: string;
  items: PickItem[];
  busy: boolean;
  onExport: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(items.map((i) => i.id)));
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? items.filter((i) => `${i.label} ${i.detail ?? ''}`.toLowerCase().includes(t)) : items;
  }, [items, q]);
  const allShownChosen = shown.length > 0 && shown.every((i) => chosen.has(i.id));
  const toggle = (id: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setShown = (on: boolean) =>
    setChosen((c) => {
      const n = new Set(c);
      for (const i of shown) {
        if (on) n.add(i.id);
        else n.delete(i.id);
      }
      return n;
    });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="mt-10 w-full max-w-lg rounded-lg bg-white p-4 shadow-xl">
        <h2 className="text-base font-semibold text-navy-900">{title}</h2>
        <p className="mt-1 text-sm text-navy-600">Choose the {noun}s to put in the Excel file.</p>
        <div className="mt-3 flex items-center gap-2">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`Filter ${noun}s`}
            aria-label={`Filter ${noun}s`}
            className="h-9 flex-1 rounded-md border border-navy-200 px-3 text-sm"
          />
          <Button variant="secondary" onClick={() => setShown(!allShownChosen)}>
            {allShownChosen ? 'Clear all' : 'Select all'}
          </Button>
        </div>
        <ul className="mt-2 max-h-72 divide-y divide-navy-100 overflow-auto rounded-md border border-navy-200" data-testid="export-pick-list">
          {shown.length === 0 && <li className="px-3 py-3 text-sm text-navy-500">No {noun}s match.</li>}
          {shown.map((i) => (
            <li key={i.id}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-navy-50">
                <input type="checkbox" checked={chosen.has(i.id)} onChange={() => toggle(i.id)} />
                <span className="font-medium text-navy-900">{i.label}</span>
                {i.detail && <span className="text-navy-500">{i.detail}</span>}
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-navy-600">
          {chosen.size} of {items.length} selected
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => onExport([...chosen])} disabled={busy || chosen.size === 0}>
            {busy ? 'Exporting…' : `Export ${chosen.size} ${noun}${chosen.size === 1 ? '' : 's'}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
