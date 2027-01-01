import type { NetworkTab } from '../../shared/schemas/reports';

/** Who made the requests, in every graph of the usage pages. */
export const ADMIN_COLOUR = '#1E3A5F';
export const VENDOR_COLOUR = '#F97316';

/** A round number at or above `v`, for the top of the vertical axis. */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

export const PERIODS: ReadonlyArray<readonly [number | 'all', string]> = [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days (kept)']];
export const kbText = (b: number) => `${(b / 1024).toFixed(1)} KB`;
export const mbText = (b: number) => `${(b / (1024 * 1024)).toFixed(3)} MB`;
/** Whichever of KB and MB reads better for the size. */
export const sizeText = (b: number) => (b >= 1024 * 1024 ? mbText(b) : kbText(b));

/** "Tab 1" for the oldest browser tab in the list, "Tab 2" for the next, and so on. The id "" is traffic that carried no tab id. */
export function tabNumbers(tabs: NetworkTab[]): Map<string, number> {
  const map = new Map<string, number>();
  [...tabs].sort((a, b) => a.firstAt.localeCompare(b.firstAt)).forEach((t, i) => map.set(t.tabId, i + 1));
  return map;
}
export const tabName = (numbers: Map<string, number>, id: string) => (id === '' ? 'Not identified' : `Tab ${numbers.get(id) ?? '?'}`);
