/** One date-time format for the whole app: dd-mmm-yyyy hh:mm:ss (24 h), e.g. 06-Dec-2026 14:05:09. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function parts(d: Date, timeZone?: string) {
  if (!timeZone) return { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds() };
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
  const get = (t: string) => Number(f.formatToParts(d).find((p) => p.type === t)?.value);
  return { y: get('year'), mo: get('month') - 1, d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') };
}

/** `timeZone` omitted = the viewer's local time (browser). Returns '—' for empty / invalid input. */
export function formatDateTime(value: string | number | Date | null | undefined, timeZone?: string): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const p = parts(d, timeZone);
  return `${pad(p.d)}-${MONTHS[p.mo]}-${p.y} ${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
}

/** Date only, same style: 06-Dec-2026. */
export const formatDateOnly = (value: string | number | Date | null | undefined, timeZone?: string): string => formatDateTime(value, timeZone).slice(0, 11).trim();
