import { createContext, useContext } from 'react';

/**
 * Tells shared pages whether they are rendered inside the frontend-only demo.
 * Real app: { demo: false, base: '' }.  Demo: { demo: true, base: '/demo' }.
 * This carries NO identity or permissions - it only changes link prefixes and which
 * (sample) labels are shown.
 */
export interface ViewMode {
  demo: boolean;
  base: '' | '/demo';
  /** Fixed sample vendor name shown in demo; undefined in the real app. */
  vendorName?: string;
}

export const ViewModeContext = createContext<ViewMode>({ demo: false, base: '' });

export const useViewMode = (): ViewMode => useContext(ViewModeContext);
