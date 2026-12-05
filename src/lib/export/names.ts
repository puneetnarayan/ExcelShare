/** Clear, safe file names: <code>_<what>_<YYYY-MM-DD>.<ext>, e.g. BHQ_PLC_ABB_2026-12-05.xlsx */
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

export const exportFileName = (parts: string[], format: ExportFormat, date = new Date()): string =>
  `${parts.map(safePart).filter(Boolean).join('_')}_${fileStamp(date)}.${format}`;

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
