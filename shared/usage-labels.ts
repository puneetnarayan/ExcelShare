/** Turns an address into a route key: the query is dropped and every id becomes ":id" (so all workbooks share one line). */
export const routeKey = (path: string): string =>
  (path.split('?')[0] ?? '').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').slice(0, 120);

export const NO_SHEET = '00000000-0000-0000-0000-000000000000';
/** The worksheet a request is about: the id after "/sheets/" (master sheet ids are used in every worksheet address), or the all-zero id. */
export const sheetIdOf = (path: string): string => /\/sheets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(path.split('?')[0] ?? '')?.[1]?.toLowerCase() ?? NO_SHEET;

/** The page (browser address) a request came from, made safe to store; anything unexpected becomes "". */
export const cleanPage = (value: string | null | undefined): string => {
  const v = routeKey(value ?? '');
  return /^\/[A-Za-z0-9/_:.-]{0,100}$/.test(v) ? v : '';
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/**
 * The page as `cleanPage` stores it, but with the id of the file that was open (the workbook of the editor, a vendor workbook, or the
 * master being compared) kept, so that the network graph can name it.
 */
export const pageWithFile = (value: string | null | undefined): string => {
  const page = cleanPage(value);
  if (!/^\/(admin|vendor)\/(vendor-)?workbooks\/:id|^\/admin\/compare/.test(page)) return page;
  const [path = '', query = ''] = (value ?? '').split('?');
  const id = (UUID.exec(path) ?? UUID.exec(/(?:^|&)workbook=([^&]*)/.exec(query)?.[1] ?? ''))?.[0].toLowerCase();
  if (!id) return page;
  return page.includes(':id') ? page.replace(':id', id) : `${page}?workbook=${id}`;
};

/** Plain-language names of the requests the app makes. First match wins; an unknown request shows its route. */
const LABELS: ReadonlyArray<readonly [string, RegExp, string]> = [
  ['GET', /^\/api\/admin\/sheets\/:id\/document$/, 'Open a master worksheet (Admin)'],
  ['PUT', /^\/api\/admin\/sheets\/:id\/document$/, 'Save a master worksheet (Admin)'],
  ['GET', /^\/api\/admin\/vendor-workbooks\/:id\/sheets\/:id\/document$/, 'Open a vendor worksheet (Admin)'],
  ['GET', /^\/api\/admin\/vendor-workbooks\/:id\/sheets\/:id\/vendor-view$/, 'Open a vendor worksheet as the vendor sees it (Admin)'],
  ['PUT', /^\/api\/admin\/vendor-workbooks\/:id\/sheets\/:id\/responses$/, 'Cell update in a vendor worksheet (Admin)'],
  ['POST', /^\/api\/admin\/vendor-workbooks\/:id\/sheets\/:id\/remove$/, 'Remove columns/rows from a vendor worksheet'],
  ['GET', /^\/api\/admin\/vendor-workbooks\/:id$/, 'Open a vendor workbook (details)'],
  ['POST', /^\/api\/admin\/vendor-workbooks\/:id\/review$/, 'Approve / reopen a vendor workbook'],
  ['POST', /^\/api\/admin\/vendor-workbooks\/:id\/returned-excel$/, 'Check or apply a returned Excel'],
  ['POST', /^\/api\/admin\/vendor-workbooks\/:id\/email-excel$/, 'E-mail an Excel to a vendor'],
  ['*', /^\/api\/admin\/vendor-workbooks\/:id\/activity$/, 'Vendor workbook activity history'],
  ['GET', /^\/api\/admin\/master-workbooks$/, 'List master workbooks'],
  ['POST', /^\/api\/admin\/master-workbooks$/, 'Create a master workbook'],
  ['*', /^\/api\/admin\/master-workbooks\/:id\/assignments$/, 'Push a workbook to vendors (assignments)'],
  ['*', /^\/api\/admin\/master-workbooks\/:id\/sheets/, 'Add / reorder worksheets'],
  ['*', /^\/api\/admin\/master-workbooks\/:id/, 'Master workbook (open, publish, edit)'],
  ['*', /^\/api\/admin\/assignments\//, 'Assignment changes (users, CC, freeze)'],
  ['*', /^\/api\/admin\/sheets\/:id\/(columns|rows|images)/, 'Worksheet structure / pictures'],
  ['*', /^\/api\/admin\/(columns|rows)\/:id/, 'Worksheet column / row / cell edit'],
  ['GET', /^\/api\/admin\/comparison/, 'Compare vendors'],
  ['*', /^\/api\/admin\/comparison/, 'Compare vendors (save / remove)'],
  ['GET', /^\/api\/admin\/reports\/flow$/, 'Flow page data'],
  ['GET', /^\/api\/admin\/reports\/connections$/, 'Package connections data'],
  ['GET', /^\/api\/admin\/reports\/idle$/, 'Time untouched data'],
  ['GET', /^\/api\/admin\/reports\/storage$/, 'Storage usage report'],
  ['GET', /^\/api\/admin\/reports\/neon-allowance$/, 'Neon allowances (side panel)'],
  ['GET', /^\/api\/admin\/reports\/transfer$/, 'Network transfer report'],
  ['GET', /^\/api\/admin\/reports\/network-usage$/, 'Network usage by action (this page)'],
  ['GET', /^\/api\/admin\/reports\/network-events$/, 'Network graph / usage by browser tab (these pages)'],
  ['GET', /^\/api\/admin\/dashboard$/, 'Dashboard'],
  ['GET', /^\/api\/admin\/search/, 'Search'],
  ['GET', /^\/api\/admin\/activity/, 'Vendor activity page'],
  ['*', /^\/api\/admin\/(vendors|vendor-directory|users|archived-users|department|categories|package-directory)/, 'Vendors, users, packages, departments'],
  ['*', /^\/api\/admin\/settings$/, 'Config settings'],
  ['*', /^\/api\/admin\/logs/, 'Audit logs'],
  ['*', /^\/api\/admin\/exports/, 'Exports'],
  ['POST', /^\/api\/admin\/workbook-loads$/, 'Workbook load-time note'],
  ['GET', /^\/api\/vendor\/workbooks\/:id\/sheets\/:id\/document$/, 'Open a worksheet (Vendor)'],
  ['PUT', /^\/api\/vendor\/workbooks\/:id\/sheets\/:id\/responses$/, 'Cell update (Vendor)'],
  ['GET', /^\/api\/vendor\/workbooks\/:id$/, 'Open a workbook (Vendor, details)'],
  ['GET', /^\/api\/vendor\/workbooks$/, 'Vendor home: list of workbooks'],
  ['POST', /^\/api\/vendor\/workbooks\/:id\/submit$/, 'Submit a workbook (Vendor)'],
  ['*', /^\/api\/vendor\/workbooks\/:id\/activity\//, 'Vendor activity heartbeat'],
  ['*', /^\/api\/vendor\/workbooks\/:id\/(email-me|email-copy|missing-required|load-time)$/, 'Vendor extras (e-mail copy, checks)'],
  ['GET', /^\/api\/vendor\/settings$/, 'App settings'],
  ['GET', /^\/api\/vendor\/images\//, 'Picture download'],
  ['GET', /^\/api\/health\/db$/, 'Database status (status bar)'],
  ['*', /^\/api\/admin\/password-reset$/, 'Forgot password'],
  ['*', /^\/api\/auth\//, 'Sign-in / session'],
];
export const usageLabel = (method: string, route: string): string => LABELS.find(([m, re]) => (m === '*' || m === method) && re.test(route))?.[2] ?? route;

/** "/admin/vendor-workbooks/:id" -> "Vendor workbook" and so on (the sidebar names). */
const PAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/admin$/, 'Dashboard'], [/^\/admin\/search/, 'Search'], [/^\/admin\/vendors/, 'Vendor/User'], [/^\/admin\/categories/, 'Packages'],
  [/^\/admin\/workbooks$/, 'Master workbooks'], [/^\/admin\/workbooks\//, 'A master workbook (editor)'], [/^\/admin\/compare/, 'Compare vendors'],
  [/^\/admin\/activity/, 'Vendor activity'], [/^\/admin\/idle/, 'Time untouched'], [/^\/admin\/connections/, 'Package connections'], [/^\/admin\/flow/, 'Flow'],
  [/^\/admin\/storage/, 'Storage usage'], [/^\/admin\/network-usage/, 'Network usage by action'], [/^\/admin\/network-graph/, 'Network graph'], [/^\/admin\/network-tabs/, 'Network usage by browser tab'], [/^\/admin\/network/, 'Network transfer'],
  [/^\/admin\/opening-times/, 'Workbook opening times'], [/^\/admin\/config/, 'Config'], [/^\/admin\/vendor-workbooks\//, 'A vendor workbook (Admin view)'],
  [/^\/vendor\/workbooks\//, 'A workbook (Vendor)'], [/^\/vendor/, 'Vendor home'],
];
export const pageLabel = (page: string): string => (page ? (PAGES.find(([re]) => re.test(page))?.[1] ?? page) : '—');
