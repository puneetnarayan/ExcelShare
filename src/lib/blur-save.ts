import type { FocusEvent } from 'react';

/**
 * Autosave for a form: call from the form's onBlur. Submits the form when a text field loses focus (Tab, or a click on
 * another field) and the form is valid. `wholeForm` waits until focus has left the form altogether, for inline
 * editors that close on save. Clicking a button inside the form is left to that button (Save submits, Cancel cancels).
 */
export function blurSave(e: FocusEvent<HTMLFormElement>, opts: { dirty?: boolean; wholeForm?: boolean } = {}): void {
  const t = e.target;
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
  if (opts.dirty === false) return;
  const next = e.relatedTarget;
  if (next instanceof HTMLButtonElement) return;
  const form = e.currentTarget;
  if (opts.wholeForm && next instanceof Node && form.contains(next)) return;
  if (!form.checkValidity()) return;
  form.requestSubmit();
}
