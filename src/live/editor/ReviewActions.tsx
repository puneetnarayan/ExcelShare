import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { errorMessage } from '@/lib/use-load';
import { adminVendorApi } from '../vendor-api';
import { ErrorNote } from '../ui';

type Action = 'approve' | 'reopen';

/** What the "Push to vendor" window already says when it opens (the Admin can change it). */
export const PUSH_TO_VENDOR_MESSAGE = 'Please update and send back';

/** Approve / request changes (SUBMITTED) or reopen (ACCEPTED) for one vendor workbook, with an optional or required comment. */
export function ReviewActions({ workbookId, status, size = 'sm', onDone, rows, alwaysShow }: { workbookId: string; status: string; size?: 'sm' | 'md'; onDone: (message: string) => void; rows?: { closed: number; total: number }; alwaysShow?: boolean }) {
  const [action, setAction] = useState<Action | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reviewable = status === 'SUBMITTED' || status === 'ACCEPTED';
  if (!reviewable && !alwaysShow) return null;
  // Final approval opens only when every row ends in "Point closed" (written by the Admin).
  const allClosed = !rows || rows.closed >= rows.total;
  const canApprove = status === 'SUBMITTED' && allClosed;
  const approveWhy = status !== 'SUBMITTED' ? 'Available once the vendor has submitted.' : !allClosed ? `${rows!.total - rows!.closed} of ${rows!.total} rows are not yet "Point closed".` : 'Approve this file.';

  const close = () => {
    setAction(null);
    setComment('');
    setError(null);
  };
  async function go() {
    if (!action) return;
    setBusy(true);
    try {
      await adminVendorApi.review(workbookId, { action, ...(comment.trim() ? { comment: comment.trim() } : {}) });
      const msg = action === 'approve' ? 'Workbook approved. It is read-only for the vendor.' : 'Workbook reopened for the vendor. Their earlier answers are kept.';
      close();
      onDone(msg);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const needsComment = action === 'reopen';
  return (
    <>
      <span className="inline-flex gap-1">
        {(status === 'SUBMITTED' || alwaysShow) && (
          <Button size={size} data-testid="review-approve" icon={false} disabled={!canApprove} title={approveWhy} onClick={() => setAction('approve')}>
            Approve
          </Button>
        )}
        <Button size={size} variant="secondary" data-testid="review-reopen" icon={false} disabled={!reviewable} title={reviewable ? undefined : 'Available once the vendor has submitted.'} onClick={() => {
            setComment(status === 'SUBMITTED' ? PUSH_TO_VENDOR_MESSAGE : '');
            setAction('reopen');
          }}>
          {status === 'ACCEPTED' ? 'Reopen' : 'Push to vendor'}
        </Button>
      </span>
      {action && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div role="dialog" aria-modal="true" data-testid="review-dialog" className="w-full max-w-md rounded-lg bg-white p-3 shadow-xl">
            <h2 className="text-base font-semibold text-navy-900">{action === 'approve' ? 'Approve this workbook?' : status === 'SUBMITTED' ? 'Push to vendor' : 'Reopen this workbook'}</h2>
            <p className="mt-1 text-sm text-navy-600">
              {action === 'approve' ? 'It stays read-only for the vendor.' : 'The vendor can edit again. Everything they entered so far is kept, and the next submission becomes a new round.'}
            </p>
            <label className="mt-3 block text-sm font-medium text-navy-800">
              {needsComment ? 'What should the vendor change? (required)' : 'Comment (optional)'}
              <textarea data-testid="review-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={4} maxLength={2000} className="mt-1 w-full rounded-md border border-navy-200 p-2 text-sm" />
            </label>
            <div className="mt-2">
              <ErrorNote message={error} />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button data-testid="review-confirm" disabled={busy || (needsComment && comment.trim().length < 3)} onClick={() => void go()}>
                {busy ? 'Working…' : action === 'approve' ? 'Approve' : status === 'SUBMITTED' ? 'Send back' : 'Reopen'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
