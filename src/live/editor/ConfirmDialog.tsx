import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { CheckIcon, TrashIcon } from '@/components/ui/IconButton';

/** Modal confirmation for destructive or hard-to-undo actions. Escape and "Cancel" never act. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger = false,
  busy = false,
  words = false,
  busyLabel = 'Working…',
  cancelLabel = 'Cancel',
  wide = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  /** Buttons with their words (Cancel / Continue) instead of icons. */
  words?: boolean;
  busyLabel?: string;
  cancelLabel?: string;
  /** Room for a table. */
  wide?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-lg bg-white p-3 shadow-xl`}>
        <h2 id="confirm-title" className="text-base font-semibold text-navy-900">
          {title}
        </h2>
        <div className="mt-2 text-sm text-navy-700">{children}</div>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} variant="secondary" {...(words ? { icon: false as const } : {})} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} icon={words ? false : danger ? <TrashIcon /> : <CheckIcon />} onClick={onConfirm} disabled={busy} aria-label={confirmLabel}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
