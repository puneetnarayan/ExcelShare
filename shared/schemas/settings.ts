import { z } from 'zod';

/** App-wide settings the Admin edits in the Config page. They apply to every workbook, Admin and vendor alike. */
export interface AppSettings {
  /** Fill of the vendor comment column (heading and cells). A pastel. */
  vendorColour: string;
  /** Fill of the Admin comment column (heading and cells). A pastel. */
  adminColour: string;
  /** The text used for "Admin" in the heading of a newly added Admin column, e.g. "JSW comments". */
  adminLabel: string;
  /** Date stamps read dd-mm-yyyy hh:mm:ss; switch off to drop the seconds. */
  showSeconds: boolean;
  /** Date stamps show the date only (dd-mm-yyyy). */
  dateOnly: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  vendorColour: '#c7eef4', // pastel cyan
  adminColour: '#fed7aa', // pastel orange
  adminLabel: 'JSW comments',
  showSeconds: true,
  dateOnly: false,
};

/** A few pastel colours that look good on a web page; the Config page offers these as one-click swatches. */
export const PASTEL_SWATCHES = ['#c7eef4', '#bfe3f7', '#d4e7fb', '#e0d4fb', '#f3d4f1', '#fcd5e3', '#fed7aa', '#fde9a8', '#d9f0b8', '#bdeccf', '#d5f5ee', '#e5e7eb'] as const;

const HEX = /^#[0-9a-f]{6}$/i;
/** Lightness (0..1) of a #rrggbb colour. */
export function lightnessOf(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255) as [number, number, number];
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
}
/** Pastel = a light colour. Anything darker than this would make black text hard to read. */
export const isPastel = (hex: string): boolean => HEX.test(hex) && lightnessOf(hex) >= 0.78;

const pastel = z.string().regex(HEX, 'Use a colour like #c7eef4').refine(isPastel, 'Only light, pastel colours can be used');

export const appSettingsSchema = z.object({
  vendorColour: pastel,
  adminColour: pastel,
  adminLabel: z.string().trim().min(1, 'Enter some text').max(60),
  showSeconds: z.boolean(),
  dateOnly: z.boolean(),
});

/** Merges a stored (possibly partial or invalid) object over the defaults. */
export function withDefaults(stored: unknown): AppSettings {
  const o = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  const colour = (v: unknown, d: string) => (typeof v === 'string' && isPastel(v) ? v : d);
  return {
    vendorColour: colour(o.vendorColour, DEFAULT_SETTINGS.vendorColour),
    adminColour: colour(o.adminColour, DEFAULT_SETTINGS.adminColour),
    adminLabel: typeof o.adminLabel === 'string' && o.adminLabel.trim() ? o.adminLabel.trim().slice(0, 60) : DEFAULT_SETTINGS.adminLabel,
    showSeconds: typeof o.showSeconds === 'boolean' ? o.showSeconds : DEFAULT_SETTINGS.showSeconds,
    dateOnly: typeof o.dateOnly === 'boolean' ? o.dateOnly : DEFAULT_SETTINGS.dateOnly,
  };
}
