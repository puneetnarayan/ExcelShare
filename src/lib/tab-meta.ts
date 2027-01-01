/**
 * Browser-tab identity: every screen gets its own favicon and a title taken from its link name, so a row of tabs that
 * were opened from links can be told apart at a glance. Pages that know a real name (a workbook, a vendor) refine it with
 * useTabName. The favicon is a small SVG data URI (an emoji on a pastel tile); the CSP already allows `img-src data:`.
 */
export const APP = 'BHQ';

interface Identity {
  title: string;
  icon: string;
}

/** First match wins, so the specific paths come before the general ones. */
const ROUTES: [RegExp, Identity][] = [
  [/^\/login/, { title: 'Sign in', icon: '🔑' }],
  [/^\/reset-password/, { title: 'Reset password', icon: '🔒' }],
  [/^\/setup/, { title: 'Setup', icon: '🛠️' }],
  [/^\/change-password/, { title: 'Change password', icon: '🔒' }],
  [/^\/admin\/?$/, { title: 'Dashboard', icon: '🏠' }],
  [/^\/(admin|vendor)\/search/, { title: 'Search', icon: '🔍' }],
  [/^\/admin\/vendors\/[^/]+/, { title: 'Vendor', icon: '🏭' }],
  [/^\/admin\/vendors/, { title: 'Vendor/User', icon: '🏢' }],
  [/^\/admin\/categories/, { title: 'Packages', icon: '🗂️' }],
  [/^\/admin\/workbooks\/[^/]+/, { title: 'Master workbook', icon: '📗' }],
  [/^\/admin\/workbooks/, { title: 'Master workbooks', icon: '📊' }],
  [/^\/admin\/vendor-workbooks\/[^/]+/, { title: 'Vendor workbook', icon: '📄' }],
  [/^\/admin\/archived/, { title: 'Archived', icon: '🗄️' }],
  [/^\/admin\/compare\/view/, { title: 'Compare view', icon: '🧮' }],
  [/^\/admin\/compare/, { title: 'Compare vendors', icon: '⚖️' }],
  [/^\/admin\/activity/, { title: 'Vendor activity', icon: '⏱️' }],
  [/^\/admin\/idle/, { title: 'Time untouched', icon: '🕒' }],
  [/^\/admin\/connections/, { title: 'Package connections', icon: '🔗' }],
  [/^\/admin\/flow/, { title: 'Flow', icon: '🧭' }],
  [/^\/admin\/storage/, { title: 'Storage usage', icon: '💾' }],
  [/^\/admin\/departments/, { title: 'Departments', icon: '🏛️' }],
  [/^\/admin\/network-usage/, { title: 'Network usage by action', icon: '🧾' }],
  [/^\/admin\/network-graph/, { title: 'Network graph', icon: '📈' }],
  [/^\/admin\/network-tabs/, { title: 'Network usage by browser tab', icon: '🗔' }],
  [/^\/admin\/network/, { title: 'Network transfer (MB)', icon: '📡' }],
  [/^\/admin\/opening-times/, { title: 'Workbook opening times', icon: '⏳' }],
  [/^\/admin\/config/, { title: 'Config', icon: '⚙️' }],
  [/^\/admin\/setup/, { title: 'Setup guide', icon: '✅' }],
  [/^\/admin\/help/, { title: 'Help', icon: '❓' }],
  [/^\/vendor\/workbooks\/[^/]+/, { title: 'Workbook', icon: '📄' }],
  [/^\/vendor/, { title: 'My workbooks', icon: '📂' }],
  [/^\/demo/, { title: 'Demo', icon: '🎬' }],
];
const FALLBACK: Identity = { title: 'Vendor Management', icon: '📋' };

export function identityFor(pathname: string): Identity {
  return ROUTES.find(([re]) => re.test(pathname))?.[1] ?? FALLBACK;
}

export function faviconHref(icon: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#e5ebf5"/>` +
    `<text x="32" y="33" font-size="40" text-anchor="middle" dominant-baseline="central">${icon}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
