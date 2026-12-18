import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/*
 * A place in the top bar, next to "Filter this page", that a page can fill with its own small controls (for example the Flow page's
 * live status). The shell provides the element; the page renders into it and the content goes away with the page.
 */
export const HeaderSlotContext = createContext<HTMLElement | null>(null);

export function InHeader({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlotContext);
  return slot ? createPortal(children, slot) : null;
}
