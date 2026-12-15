/** Clear, safe file names, e.g. Projects_BHQ_PLC_ABB_2026-12-05_14-30.xlsx */
export const fileStamp = (d = new Date()): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const safePart = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'export';

export type ExportFormat = 'xlsx' | 'pdf';

/** The time as hh-mm: a colon cannot be used in a file name on Windows. */
export const timeStamp = (d = new Date()): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}-${p(d.getMinutes())}`;
};

/** <department>_<what>_<YYYY-MM-DD>_<hh-mm>.<ext>: the department (when known) first, the date and time last. */
export const exportFileName = (parts: string[], format: ExportFormat, date = new Date()): string =>
  `${parts.map(safePart).filter(Boolean).join('_')}_${fileStamp(date)}_${timeStamp(date)}.${format}`;

/** Excel sheet names: max 31 characters, none of []:*?/\ , unique ignoring case. */
export function excelSheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const base = (raw.replace(/[[\]:*?/\\]/g, '_').trim() || 'Sheet').slice(0, 31);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}
