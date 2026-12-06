import { formatDateOnly } from './format-datetime.js';

/** Column/row header date in the app-wide style: 05-Dec-2026. (`now` kept for call compatibility.) */
export function formatHeaderDate(iso: string): string {
  const s = formatDateOnly(iso);
  return s === '—' ? '' : s;
}
