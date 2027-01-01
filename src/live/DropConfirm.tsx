import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from './editor/ConfirmDialog';

/** Asked after every drop of an Excel file, before anything is read: Continue or Cancel. */
export function DropConfirm({ fileName, children, onContinue, onCancel }: { fileName: string; /** What happens with the file. */ children: ReactNode; onContinue: () => void; onCancel: () => void }) {
  return createPortal(
    <ConfirmDialog title="Continue with this file?" confirmLabel="Continue" words onConfirm={onContinue} onCancel={onCancel}>
      <div data-testid="drop-confirm" className="space-y-1">
        <p className="font-semibold text-navy-900 [overflow-wrap:anywhere]">{fileName}</p>
        {children}
      </div>
    </ConfirmDialog>,
    document.body,
  );
}
