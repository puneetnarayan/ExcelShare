import { useState, type ReactNode } from 'react';

const storeKey = (page: string) => `bhq.view.${page}`;
/** The diagram, unless this browser was last switched to the table on this page. */
export const loadFlowView = (page: string): boolean => {
  try {
    return localStorage.getItem(storeKey(page)) !== 'table';
  } catch {
    return true;
  }
};

/** Which view a page shows (diagram by default, remembered per page on this browser), and the switch for its heading. */
export function useFlowView(page: string): { flow: boolean; toggle: ReactNode } {
  const [flow, setFlow] = useState(() => loadFlowView(page));
  const choose = (next: boolean) => {
    setFlow(next);
    try {
      if (next) localStorage.removeItem(storeKey(page));
      else localStorage.setItem(storeKey(page), 'table');
    } catch {
      /* the view still changes; it is just not remembered */
    }
  };
  const part = (value: boolean, label: string, path: string) => (
    <button type="button" aria-pressed={flow === value} data-testid={`view-${value ? 'flow' : 'table'}`} onClick={() => choose(value)} title={value ? 'Show as a diagram' : 'Show as a table'} className="view-toggle-part">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
      {label}
    </button>
  );
  return {
    flow,
    toggle: (
      <div role="group" aria-label="View" data-testid="view-toggle" className="view-toggle">
        {part(true, 'Diagram', 'M3 9h6v6H3zM15 4h6v5h-6zM15 15h6v5h-6zM9 12h3M12 6.5v11M12 6.5h3M12 17.5h3')}
        {part(false, 'Table', 'M3 5h18v14H3zM3 10h18M3 14.5h18M9 5v14')}
      </div>
    ),
  };
}
