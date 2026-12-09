export interface StampOptions {
  /** Show the seconds (hh:mm:ss). Default true. */
  seconds?: boolean;
  /** Same as `seconds` (the Config setting's own name), so the settings object can be passed as it is. */
  showSeconds?: boolean;
  /** Show the date only (dd-mm-yyyy). Default false. */
  dateOnly?: boolean;
}

/** "dd-mm-yyyy hh:mm:ss" in Indian time, e.g. 08-12-2026 15:26:07. Used for the dates of the Admin / vendor comment columns. */
export function stampText(d: Date = new Date(), opts: StampOptions = {}): string {
  const { dateOnly = false } = opts;
  const seconds = opts.seconds ?? opts.showSeconds ?? true;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const date = `${get('day')}-${get('month')}-${get('year')}`;
  if (dateOnly) return date;
  return `${date} ${get('hour')}:${get('minute')}${seconds ? `:${get('second')}` : ''}`;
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
