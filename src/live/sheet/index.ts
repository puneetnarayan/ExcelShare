import { pageCode } from '@/lib/page-code';

/** The spreadsheet engine is large, so it is only downloaded when a worksheet is opened. */
export const LazySheetEngine = pageCode(() => import('./SheetEngine').then((m) => m.default), 'Loading spreadsheet');
export type { EngineApi, SaveState, VendorEdit, SheetController } from './controller';
export type { LoadedDocument } from './adapter';
export { splitForOpening, type LaterSheet } from './opening';
