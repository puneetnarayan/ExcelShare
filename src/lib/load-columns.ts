/** Table columns of the opening-times list, in order: [heading, text of the cell]. Works on lines written by older versions too (missing parts stay empty). */
export const LOAD_COLUMNS = ['View', 'Tints', 'Wait', 'Engine code', 'Engine setup', 'Settings', 'Sheets built', 'Display', 'Editor started', 'Grid painted', 'Ready', 'Row fit passes', 'Row fit total', 'Longest row fit', 'Fit: height (s)', 'Fit: merged (s)', 'Fit: compact (s)', 'Compact: changes', 'Compact: reading (s)', 'Compact: setting (s)', 'Rows shortened', 'Rows fitted', 'Sheet rows', 'Data downloaded (KB)', 'Cells in workbook', 'API calls', 'API span', 'Slowest call', 'Server time', 'Page code ready', 'Tinted cells', 'Rectangles', 'Drawn (ms)'] as const;
export function loadColumns(detail: string): string[] {
  const g = (re: RegExp, n = 1) => re.exec(detail)?.[n] ?? '';
  const sec = (name: string) => g(new RegExp(`(?:^|· )${name} ([\\d.]+)`));
  const view = g(/(Admin|Vendor|admin|vendor) view/);
  const tints = g(/tints (ON|OFF)/);
  const api = /api: (\d+) calls over ([\d.]+) s; slowest (\S+) ([\d.]+) s(?: \(server ([\d.]+) s\))?/.exec(detail);
  const cp = /compact: (\d+) changes, read ([\d.]+) s, set ([\d.]+) s, rows shortened (\d+)/.exec(detail);
  const t = /tints: (\d+) cells in (\d+) rectangles, drawn in (\d+) ms/.exec(detail);
  return [
    view ? view.charAt(0).toUpperCase() + view.slice(1).toLowerCase() : '',
    tints,
    sec('wait'),
    sec('engine code'),
    sec('engine setup'),
    sec('settings'),
    sec('sheets built'),
    sec('display'),
    g(/editor started ([\d.]+) s/),
    g(/grid painted ([\d.]+) s/),
    g(/ready ([\d.]+) s/),
    g(/row fit (\d+) passes/),
    g(/row fit \d+ passes, ([\d.]+) s/),
    g(/longest ([\d.]+) s/),
    g(/fit parts: auto ([\d.]+) s/),
    g(/merged ([\d.]+) s/),
    g(/tighten ([\d.]+) s/),
    cp?.[1] ?? '',
    cp?.[2] ?? '',
    cp?.[3] ?? '',
    cp?.[4] ?? '',
    g(/rows fitted (\d+) of/),
    g(/rows fitted \d+ of (\d+)/),
    g(/data (\d+) KB/),
    g(/cells (\d+)/),
    api ? api[1]! : detail.includes('api: none') ? '0' : '',
    api ? api[2]! : '',
    api ? `${api[3]} ${api[4]} s` : '',
    api?.[5] ?? '',
    g(/page code ready at ([\d.]+) s/),
    t?.[1] ?? '',
    t?.[2] ?? '',
    t?.[3] ?? '',
  ];
}
