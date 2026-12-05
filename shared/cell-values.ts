import type { ColumnDataType } from './constants.js';

export type CellScalar = string | number | boolean | null;

export const MAX_TEXT_LENGTH = 1_000;
export const MAX_LONG_TEXT_LENGTH = 20_000;
export const MAX_NUMBER = 1e15;

export interface CellTypeConfig {
  dataType: ColumnDataType;
  /** Allowed options for SELECT columns. */
  choices?: readonly string[];
}

export type CellCheck = { ok: true; value: CellScalar } | { ok: false; message: string };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(v: string): boolean {
  const m = ISO_DATE.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/**
 * Validates and normalises one cell value for its column type. Shared by the server (the
 * authority) and the browser (instant feedback). An empty value is stored as null; whether
 * a value is REQUIRED is a vendor-submission rule, not a master-editing rule.
 */
export function checkCellValue(config: CellTypeConfig, raw: unknown): CellCheck {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === 'string' && raw.trim() === '') return { ok: true, value: null };

  switch (config.dataType) {
    case 'TEXT':
    case 'LONG_TEXT': {
      if (typeof raw !== 'string') return { ok: false, message: 'Text is expected' };
      const max = config.dataType === 'TEXT' ? MAX_TEXT_LENGTH : MAX_LONG_TEXT_LENGTH;
      if (raw.length > max) return { ok: false, message: `Too long (maximum ${max} characters)` };
      return { ok: true, value: raw };
    }
    case 'NUMBER':
    case 'CURRENCY': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/,/g, '').trim()) : Number.NaN;
      if (!Number.isFinite(n)) return { ok: false, message: 'A number is expected' };
      if (Math.abs(n) >= MAX_NUMBER) return { ok: false, message: 'Number is too large' };
      return { ok: true, value: n };
    }
    case 'DATE': {
      if (typeof raw !== 'string' || !isValidIsoDate(raw.trim())) return { ok: false, message: 'A valid date (YYYY-MM-DD) is expected' };
      return { ok: true, value: raw.trim() };
    }
    case 'BOOLEAN': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      if (raw === 'true') return { ok: true, value: true };
      if (raw === 'false') return { ok: true, value: false };
      return { ok: false, message: 'Yes or No is expected' };
    }
    case 'SELECT': {
      if (typeof raw !== 'string') return { ok: false, message: 'Pick one of the listed options' };
      if (!config.choices?.includes(raw)) return { ok: false, message: 'Not one of the listed options' };
      return { ok: true, value: raw };
    }
  }
}
