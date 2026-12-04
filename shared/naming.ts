/*
 * Package / vendor workbook naming (used by Phase 5 generation and by the vendor UI).
 *
 *   package code BHQ_PLC + vendor code ABB  ->  workbook code BHQ_PLC_ABB, file BHQ_PLC_ABB.xlsx
 *
 * The NAME is only a label. Every relationship (package -> master workbook -> vendor workbook ->
 * vendor) is stored by stable database ids, so renaming a file or code never breaks a link, and
 * two vendors can share one package code while each keeps its own unique vendor id and code.
 */
const sanitize = (code: string) =>
  code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");

export function buildVendorWorkbookCode(
  packageCode: string,
  vendorCode: string,
): string {
  const pkg = sanitize(packageCode);
  const vendor = sanitize(vendorCode);
  if (!pkg || !vendor)
    throw new Error("Package code and vendor code are both required");
  return `${pkg}_${vendor}`;
}

export function buildVendorWorkbookName(
  packageCode: string,
  vendorCode: string,
): string {
  return `${buildVendorWorkbookCode(packageCode, vendorCode)}.xlsx`;
}
