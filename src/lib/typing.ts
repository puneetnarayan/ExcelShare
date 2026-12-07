/** The spreadsheet's cell editor is on screen (it is hidden while the grid merely has the focus). */
export function cellEditorOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[data-u-comp="editor"]')].some(
    (el) => !el.id && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden',
  );
}

/**
 * True when a key is just a character the user is typing. Inside the spreadsheet the focus always sits in a hidden
 * editable element, so there "typing" means the cell editor is open or the formula bar is in use.
 */
export function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return true;
  if (t.closest('[data-u-comp]')) return cellEditorOpen() || !!t.closest('[data-u-comp="formula-editor"]');
  return t.isContentEditable;
}
