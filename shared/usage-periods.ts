/** What was read from Neon on one day (India time), by the Admin side and by vendors. */
export interface UsageDay {
  /** "YYYY-MM-DD" */
  day: string;
  adminBytes: number;
  vendorBytes: number;
  calls: number;
}
export interface DailyUsageReport {
  /** False when the log could not be read. */
  measuring: boolean;
  /** Today in India, "YYYY-MM-DD". */
  today: string;
  /** Oldest first; a day without traffic has no line. */
  days: UsageDay[];
}

/** Adds the daily figures up per day, week (Monday to Sunday) or month. Days are plain "YYYY-MM-DD" texts in India time. */
export type UsagePeriod = 'day' | 'week' | 'month';
export interface PeriodUsage {
  /** First day of the period, "YYYY-MM-DD"; also its sort key. */
  key: string;
  /** In the table: "01-Jan-2027", "28-Dec-2026 to 03-Jan-2027", "Jan-2027". */
  label: string;
  /** Under the bar. */
  short: string;
  /** Why the period is not complete; '' when it is. */
  note: string;
  adminBytes: number;
  vendorBytes: number;
  calls: number;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const short = (day: string) => `${day.slice(8)}-${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const long = (day: string) => `${short(day)}-${day.slice(0, 4)}`;

/** Oldest first. Every period from the first counted day until today is there, also those in which nothing was read. */
export function usageByPeriod(days: readonly UsageDay[], today: string, period: UsagePeriod): PeriodUsage[] {
  const first = days.reduce((m, d) => (d.day < m ? d.day : m), days[0]?.day ?? '');
  if (!first) return [];
  const last = days.reduce((m, d) => (d.day > m ? d.day : m), today);
  const byDay = new Map(days.map((d) => [d.day, d] as const));
  const out = new Map<string, PeriodUsage>();
  for (let t = ms(first); t <= ms(last); t += DAY) {
    const day = iso(t);
    const key = period === 'day' ? day : period === 'week' ? iso(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY) : `${day.slice(0, 7)}-01`;
    let p = out.get(key);
    if (!p) {
      const end = period === 'day' ? key : period === 'week' ? iso(ms(key) + 6 * DAY) : iso(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0));
      const notes: string[] = [];
      if (key < first) notes.push(`counting began ${short(first)}`);
      if (end >= last) notes.push(period === 'day' ? 'today, so far' : `this ${period}, so far`);
      const month = `${MONTHS[Number(key.slice(5, 7)) - 1]}-${key.slice(0, 4)}`;
      p = {
        key,
        label: period === 'day' ? long(key) : period === 'week' ? `${long(key)} to ${long(end)}` : month,
        short: period === 'day' ? short(key) : period === 'week' ? `${short(key)} to ${short(end)}` : month,
        note: notes.join('; '),
        adminBytes: 0,
        vendorBytes: 0,
        calls: 0,
      };
      out.set(key, p);
    }
    const d = byDay.get(day);
    if (d) {
      p.adminBytes += d.adminBytes;
      p.vendorBytes += d.vendorBytes;
      p.calls += d.calls;
    }
  }
  return [...out.values()];
}
