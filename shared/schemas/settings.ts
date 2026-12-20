import { z } from 'zod';

/** App-wide settings the Admin edits in the Config page. They apply to every workbook, Admin and vendor alike. */
export interface AppSettings {
  /** Fill of the vendor comment column (heading and cells). A pastel. */
  vendorColour: string;
  /** Fill of the Admin comment column (heading and cells). A pastel. */
  adminColour: string;
  /** The text used for "Admin" in the heading of a newly added Admin column, e.g. "JSW comments". */
  adminLabel: string;
  /** Date stamps read dd-mm-yyyy hh:mm; switch on to add the seconds (hh:mm:ss). */
  showSeconds: boolean;
  /** Date stamps show the date only (dd-mm-yyyy). */
  dateOnly: boolean;
  /** Semi-colon separated texts that are centred in the cell whenever they are entered (a cell whose whole text is one of them). */
  centerTexts: string;
  /** Blinking status texts and busy buttons ("Syncing…", "Publishing…") blink fast instead of beating slowly like a heart. */
  fastBlink: boolean;
  /** Vendors do not see the changed-cell tints of their own work (only the few yellow cells the master changed). The Admin always sees every tint. */
  hideVendorTints: boolean;
  /** Vendors see no Config colour on the cells of the Admin comment column (the heading keeps its colour). The Admin always sees it. */
  hideAdminColumnTint: boolean;
  /** The Admin sees no changed-cell tints either (the yellow master changes stay). Off by default: the Admin sees every tint. */
  hideAdminTints: boolean;
  /** Tables can be grouped by dragging a column heading into the bar above them. On by default. */
  allowGrouping: boolean;
  /** Admin sidebar pages (their paths, e.g. "/admin/idle") that are switched off in Config: they do not open and a short message shows instead. */
  blockedTabs: string[];
  /** The Flow page re-reads its data by itself every `flowRefreshSeconds` seconds. Off by default (the page has a Refresh now button). */
  flowAutoRefresh: boolean;
  /** Seconds between the Flow page's automatic refreshes (when on). */
  flowRefreshSeconds: number;
}

export const FLOW_REFRESH_MIN = 5;
export const FLOW_REFRESH_MAX = 3600;

/** Pages that can never be switched off (the Dashboard is where a blocked page sends you; Config is where it is switched back on). */
export const ALWAYS_OPEN_TABS: readonly string[] = ['/admin', '/admin/config'];

export const DEFAULT_SETTINGS: AppSettings = {
  vendorColour: '#c7eef4', // pastel cyan
  adminColour: '#fed7aa', // pastel orange
  adminLabel: 'JSW comments',
  showSeconds: false,
  dateOnly: false,
  centerTexts: 'Noted; Agreed; Accepted; Accepted for compliance',
  fastBlink: false,
  hideVendorTints: true,
  hideAdminColumnTint: true,
  hideAdminTints: false,
  allowGrouping: true,
  blockedTabs: [],
  flowAutoRefresh: false,
  flowRefreshSeconds: 60,
};

/** "Noted; Agreed" -> ["noted", "agreed"]: trimmed, lower-cased, without empty or repeated entries. */
export function parseCenterTexts(list: string): string[] {
  return [...new Set(list.split(';').map((t) => t.trim().toLowerCase()).filter(Boolean))];
}
/** Is the whole text of a cell one of the centre texts? (Any case, surrounding spaces ignored.) */
export const isCenterText = (v: unknown, words: readonly string[]): boolean => typeof v === 'string' && words.length > 0 && words.includes(v.trim().toLowerCase());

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
  centerTexts: z.string().max(500, 'Keep the list under 500 characters'),
  fastBlink: z.boolean().default(false),
  hideVendorTints: z.boolean().default(true),
  hideAdminColumnTint: z.boolean().default(true),
  hideAdminTints: z.boolean().default(false),
  allowGrouping: z.boolean().default(true),
  blockedTabs: z.array(z.string().regex(/^\/admin(\/[a-z-]+)?$/).max(60)).max(40).default([]),
  flowAutoRefresh: z.boolean().default(false),
  flowRefreshSeconds: z.number().int().min(FLOW_REFRESH_MIN, `At least ${FLOW_REFRESH_MIN} seconds`).max(FLOW_REFRESH_MAX, `At most ${FLOW_REFRESH_MAX} seconds`).default(60),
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
    centerTexts: typeof o.centerTexts === 'string' ? o.centerTexts.slice(0, 500) : DEFAULT_SETTINGS.centerTexts,
    fastBlink: typeof o.fastBlink === 'boolean' ? o.fastBlink : DEFAULT_SETTINGS.fastBlink,
    hideVendorTints: typeof o.hideVendorTints === 'boolean' ? o.hideVendorTints : DEFAULT_SETTINGS.hideVendorTints,
    hideAdminColumnTint: typeof o.hideAdminColumnTint === 'boolean' ? o.hideAdminColumnTint : DEFAULT_SETTINGS.hideAdminColumnTint,
    hideAdminTints: typeof o.hideAdminTints === 'boolean' ? o.hideAdminTints : DEFAULT_SETTINGS.hideAdminTints,
    allowGrouping: typeof o.allowGrouping === 'boolean' ? o.allowGrouping : DEFAULT_SETTINGS.allowGrouping,
    blockedTabs: Array.isArray(o.blockedTabs) ? [...new Set(o.blockedTabs.filter((t): t is string => typeof t === 'string' && /^\/admin(\/[a-z-]+)?$/.test(t) && !ALWAYS_OPEN_TABS.includes(t)))] : [],
    flowAutoRefresh: typeof o.flowAutoRefresh === 'boolean' ? o.flowAutoRefresh : DEFAULT_SETTINGS.flowAutoRefresh,
    flowRefreshSeconds:
      typeof o.flowRefreshSeconds === 'number' && Number.isFinite(o.flowRefreshSeconds)
        ? Math.min(FLOW_REFRESH_MAX, Math.max(FLOW_REFRESH_MIN, Math.round(o.flowRefreshSeconds)))
        : DEFAULT_SETTINGS.flowRefreshSeconds,
  };
}
