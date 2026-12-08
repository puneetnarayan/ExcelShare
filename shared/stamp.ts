/** "dd-mm-yy hh:mm" in Indian time, e.g. 08-12-26 15:26. Used for the dates of the Admin / vendor comment columns. */
export function stampText(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}-${get('month')}-${get('year')} ${get('hour')}:${get('minute')}`;
}

/**
 * Splits a comment column's name into its title and its date line: "JSW comments dt 08-12-26 15:26" -> title "JSW comments",
 * date line "dt: 08-12-26 15:26". A name without "dt" has no date line.
 */
export function splitHeaderDate(header: string): { title: string; dateLine: string | null } {
  const m = /^(.*?)\s*\bdt\b\.?:?\s*(.*)$/is.exec(header.trim());
  if (!m || !m[1]!.trim()) return { title: header.trim(), dateLine: null };
  return { title: m[1]!.trim(), dateLine: `dt: ${m[2]!.trim()}`.trim() };
}
