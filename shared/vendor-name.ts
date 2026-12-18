/**
 * In the heading rows of a vendor's Excel file the word "vendor" (any case, whole word) is replaced by that vendor's own name,
 * e.g. "Vendor comment dt: 04-11-2026" becomes "Schneider comment dt: 04-11-2026". The same rule is applied when the returned file is
 * checked, so the changed headings never count as changes.
 */
export const vendorize = (text: string, vendorName: string): string => {
  const name = vendorName.trim();
  return name ? text.replace(/\bvendor\b/gi, () => name) : text;
};
