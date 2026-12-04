import type { ColumnDataType } from '@shared/constants';
import type { CellScalar } from '@shared/cell-values';

export const COLUMN_TYPE_LABELS: Record<ColumnDataType, string> = {
  TEXT: 'Text',
  LONG_TEXT: 'Long text',
  NUMBER: 'Number',
  CURRENCY: 'Currency',
  DATE: 'Date',
  BOOLEAN: 'Yes / No',
  SELECT: 'Dropdown',
};
export const COLUMN_TYPE_ORDER: ColumnDataType[] = ['TEXT', 'LONG_TEXT', 'NUMBER', 'CURRENCY', 'DATE', 'BOOLEAN', 'SELECT'];

/** Cell value -> the string an input shows. */
export const toInputText = (v: CellScalar): string => (v === null || v === undefined ? '' : typeof v === 'boolean' ? String(v) : String(v));
