import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { useAppSettings } from '@/lib/app-settings';
import { errorMessage, useLoad } from '@/lib/use-load';
import { AddColumnDialog, type ColumnKind } from './AddColumnDialog';

/**
 * "+ Add Admin column" -> "+ Add vendor column" -> "Undo ..." for the Admin, as on the comparison page. The columns are added to the
 * master workbook (so every vendor gets them); `onChanged` reloads the page the buttons are on.
 */
export function CommentColumnButtons({ masterWorkbookId, onChanged, vendor }: { masterWorkbookId: string; onChanged: () => void; /** The vendor whose file this is: the dialog offers "this vendor only" (selected) or all vendors. */ vendor?: { id: string; name: string; code: string } }) {
  const { adminLabel } = useAppSettings();
  const state = useLoad(() => adminApi.reviewColumnState(masterWorkbookId), [masterWorkbookId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = state.data;
  const [dialog, setDialog] = useState<ColumnKind | null>(null);
  async function run(action: 'admin' | 'vendor' | 'undo', name?: string, mode: 'new' | 'copy' = 'new', vendorIds?: string[] | null) {
    setDialog(null);
    setBusy(true);
    setError(null);
    try {
      if (action === 'undo') await adminApi.undoReviewColumn(masterWorkbookId);
      else await adminApi.addReviewColumn(masterWorkbookId, name?.trim() || undefined, action, mode, vendorIds ?? undefined);
      state.reload();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(ordinal: number, header: string) {
    if (!window.confirm(`Delete the column “${header.replace(/\s+/g, ' ')}” from this workbook (every vendor's file)? It is archived, so its history is kept.`)) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.removeReviewColumn(masterWorkbookId, ordinal);
      state.reload();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (!s) return null;
  return (
    <>
      <Button size="sm" variant="secondary" data-testid="add-review-column" icon={false} disabled={busy} onClick={() => setDialog('admin')}>
        {busy ? 'Adding…' : '+ Add Admin column'}
      </Button>
      <Button size="sm" variant="secondary" data-testid="add-vendor-column" icon={false} disabled={busy} onClick={() => setDialog('vendor')}>
        {busy ? 'Adding…' : '+ Add vendor column'}
      </Button>
      {s.undo && (
        <Button size="sm" variant="secondary" data-testid="undo-column" icon={false} disabled={busy} title={`Remove the ${s.undo === 'admin' ? 'Admin' : 'vendor'} column that was added last`} onClick={() => void run('undo')}>
          ↶ Undo {s.undo === 'admin' ? 'Admin' : 'vendor'} column
        </Button>
      )}
      {s.columns.length > 0 && (
        <select data-testid="delete-added-column" aria-label="Delete an added column" disabled={busy} value="" onChange={(e) => { const c = s.columns.find((x) => String(x.ordinal) === e.target.value); if (c) void remove(c.ordinal, c.header); }} className="h-8 rounded border border-navy-200 bg-white px-2 text-xs">
          <option value="">Delete column…</option>
          {s.columns.map((c) => (
            <option key={c.ordinal} value={c.ordinal}>
              {c.kind === 'admin' ? 'Admin' : 'Vendor'}{c.forVendorNames.length ? ` (${c.forVendorNames.join(', ').slice(0, 40)})` : ''}: {c.header.replace(/\s+/g, ' ').slice(0, 40)}
            </option>
          ))}
        </select>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
      {dialog && <AddColumnDialog kind={dialog} hasPrevious={dialog === 'admin' && s.admin} defaultName={dialog === 'admin' ? `${adminLabel} dt: {{date}}` : 'Vendor comment dt: {{date}}'} onCancel={() => setDialog(null)} vendors={vendor ? [vendor] : []} defaultVendorIds={vendor ? [vendor.id] : []} onConfirm={(name, mode, vendorIds) => void run(dialog, name, mode, vendorIds)} />}
    </>
  );
}
