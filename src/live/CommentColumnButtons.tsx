import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { adminApi } from '@/lib/admin-api';
import { useAppSettings } from '@/lib/app-settings';
import { errorMessage, useLoad } from '@/lib/use-load';

/**
 * "+ Add Admin column" -> "+ Add vendor column" -> "Undo ..." for the Admin, as on the comparison page. The columns are added to the
 * master workbook (so every vendor gets them); `onChanged` reloads the page the buttons are on.
 */
export function CommentColumnButtons({ masterWorkbookId, onChanged }: { masterWorkbookId: string; onChanged: () => void }) {
  const { adminLabel } = useAppSettings();
  const state = useLoad(() => adminApi.reviewColumnState(masterWorkbookId), [masterWorkbookId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = state.data;
  async function change(action: 'admin' | 'vendor' | 'undo') {
    let name: string | null = null;
    if (action !== 'undo') {
      name = window.prompt(
        action === 'admin' ? "Name of the new Admin column (added for every vendor). {{date}} becomes today's date and time." : "Name of the new vendor column (vendors can write in it). {{date}} becomes each vendor's submission date and time.",
        action === 'admin' ? `${adminLabel} dt: {{date}}` : 'Vendor comment dt: {{date}}',
      );
      if (name === null) return;
    }
    setBusy(true);
    setError(null);
    try {
      if (action === 'undo') await adminApi.undoReviewColumn(masterWorkbookId);
      else await adminApi.addReviewColumn(masterWorkbookId, name?.trim() || undefined, action);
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
      {!s.admin && (
        <Button size="sm" variant="secondary" data-testid="add-review-column" disabled={busy} onClick={() => void change('admin')}>
          {busy ? 'Adding…' : '+ Add Admin column'}
        </Button>
      )}
      {s.admin && !s.vendor && (
        <Button size="sm" variant="secondary" data-testid="add-vendor-column" disabled={busy} onClick={() => void change('vendor')}>
          {busy ? 'Adding…' : '+ Add vendor column'}
        </Button>
      )}
      {s.undo && (
        <Button size="sm" variant="secondary" data-testid="undo-column" disabled={busy} title={`Remove the ${s.undo === 'admin' ? 'Admin' : 'vendor'} column that was added last`} onClick={() => void change('undo')}>
          ↶ Undo {s.undo === 'admin' ? 'Admin' : 'vendor'} column
        </Button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </>
  );
}
