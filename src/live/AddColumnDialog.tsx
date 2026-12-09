import { useState } from 'react';
import { Button } from '@/components/ui/Button';

export type ColumnKind = 'admin' | 'vendor';

/**
 * Asks for the name of a new Admin / vendor column. When an Admin column already exists, the Admin first chooses between a copy of
 * the column added just before it (same title, same text in every vendor's file) and a new empty column.
 */
export function AddColumnDialog({ kind, hasPrevious, defaultName, vendors = [], defaultVendorId = null, onCancel, onConfirm }: { kind: ColumnKind; hasPrevious: boolean; defaultName: string; vendors?: { id: string; name: string; code: string }[]; defaultVendorId?: string | null; onCancel: () => void; onConfirm: (name: string, mode: 'new' | 'copy', vendorId: string | null) => void }) {
  const canCopy = kind === 'admin' && hasPrevious;
  const [mode, setMode] = useState<'new' | 'copy'>(canCopy ? 'copy' : 'new');
  const [name, setName] = useState(defaultName);
  const [vendorId, setVendorId] = useState<string | null>(defaultVendorId);
  const word = kind === 'admin' ? 'Admin' : 'vendor';
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label={`Add ${word} column`} data-testid="add-column-dialog">
      <div className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 shadow-xl">
        <h2 className="text-sm font-semibold text-navy-900">Add {word} column</h2>
        {canCopy && (
          <fieldset className="space-y-1.5 text-sm">
            <label className="flex items-start gap-2">
              <input type="radio" name="add-mode" data-testid="add-mode-copy" checked={mode === 'copy'} onChange={() => setMode('copy')} />
              <span>
                <b>Copy of the previous Admin column</b>
                <span className="block text-xs text-navy-500">Same title and the same text in every vendor&apos;s file; edit what changes.</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="add-mode" data-testid="add-mode-new" checked={mode === 'new'} onChange={() => setMode('new')} />
              <span>
                <b>New column</b>
                <span className="block text-xs text-navy-500">An empty column.</span>
              </span>
            </label>
          </fieldset>
        )}
        {vendors.length > 0 && (
          <fieldset className="space-y-1 text-sm" data-testid="add-column-vendors">
            <legend className="mb-1 text-xs font-semibold text-navy-700">For which vendor?</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="add-vendor" data-testid="add-vendor-all" checked={vendorId === null} onChange={() => setVendorId(null)} />
              <b>All vendors</b>
            </label>
            <div className="max-h-44 space-y-1 overflow-y-auto rounded border border-navy-100 p-1.5">
              {vendors.map((v) => (
                <label key={v.id} className="flex items-center gap-2">
                  <input type="radio" name="add-vendor" data-testid={`add-vendor-${v.code}`} checked={vendorId === v.id} onChange={() => setVendorId(v.id)} />
                  <span>
                    {v.name} <span className="font-mono text-xs text-navy-500">{v.code}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className="block text-sm">
          <span className="text-xs text-navy-500">{kind === 'admin' ? "Column name. {{date}} becomes each vendor's date: when the Admin approved or asked for changes." : "Column name. {{date}} becomes each vendor's submission date and time."}</span>
          <input data-testid="add-column-name" className="mt-1 w-full rounded-md border border-navy-200 px-2 py-1.5 text-sm" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" data-testid="add-column-confirm" onClick={() => onConfirm(name, mode, vendorId)}>
            Add column
          </Button>
        </div>
      </div>
    </div>
  );
}
