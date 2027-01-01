import { createPortal } from 'react-dom';

export interface TipPlace {
  x: number;
  y: number;
  /** Under the element instead of above it (no room above). */
  below: boolean;
}
const NEED = 110;
/** Where the tip goes: centred above the element, or under it when it is at the very top of the window. */
export function tipPlace(el: Element): TipPlace {
  const r = el.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 210), Math.max(210, window.innerWidth - 210));
  return r.top < NEED ? { x, y: r.bottom + 12, below: true } : { x, y: r.top - 12, below: false };
}
/** True while the pointer only moved to another part of the same element (no real "leave"). */
export const stillInside = (e: { currentTarget: EventTarget & Element; relatedTarget: EventTarget | null }): boolean => !!e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node);

/** The large hint shown while an Excel file is held over a vendor; it goes away when the file is dropped or moved off. */
export function DropTip({ at, vendor, all = false }: { at: TipPlace; vendor: string; /** Over a package: every vendor of it gets the worksheets. */ all?: boolean }) {
  return createPortal(
    <div role="tooltip" data-testid="drop-tip" style={{ left: at.x, top: at.y, transform: `translate(-50%, ${at.below ? '0' : '-100%'})` }} className="pointer-events-none fixed z-[90] w-[400px] max-w-[95vw] rounded-xl border-2 border-white bg-navy-900 px-5 py-3 text-center text-white shadow-2xl">
      <p className="text-lg font-bold leading-tight [overflow-wrap:anywhere]">Drop here for {all ? <>ALL vendors of {vendor}</> : vendor}</p>
      <p className="mt-0.5 text-sm text-navy-100">{all ? 'The worksheets are listed for your approval, then added to the master and to every vendor.' : 'New worksheets in the file are listed for your approval, then added.'}</p>
      <span aria-hidden="true" className={`absolute left-1/2 size-4 -translate-x-1/2 rotate-45 bg-navy-900 ${at.below ? '-top-2' : '-bottom-2'}`} />
    </div>,
    document.body,
  );
}
