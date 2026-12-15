import { TipAbove } from './IconButton';

/** Small trash-can icon button. In this app "delete" means archive: nothing is erased, so it can always be restored. */
export function TrashButton({ label, onClick, disabled, tipAbove }: { label: string; onClick: () => void; disabled?: boolean; tipAbove?: boolean }) {
  const button = (
    <button
      type="button"
      {...(tipAbove ? {} : { title: label })}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="btn btn-danger h-7 w-7"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" />
      </svg>
    </button>
  );
  return tipAbove ? <TipAbove label={label}>{button}</TipAbove> : button;
}
