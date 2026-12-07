import { lazy } from 'react';

/** The spreadsheet engine is large, so it is only downloaded when a worksheet is opened. */
export const LazySheetEngine = lazy(() => import('./SheetEngine'));
export type { EngineApi, SaveState, VendorEdit } from './controller';
export type { LoadedDocument } from './adapter';
