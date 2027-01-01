/** "Price" -> "Price (2)" when a worksheet of that name already exists (letter case does not matter). */
export function uniqueSheetName(wanted: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const base = wanted.trim().slice(0, 100) || 'Sheet';
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = ` (${n})`;
    const name = `${base.slice(0, 100 - suffix.length)}${suffix}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return `${base.slice(0, 90)} (${Date.now() % 100000})`;
}

/**
 * The names the worksheets of a dropped file get in a workbook, in order. A name that is taken (in the workbook, or by an earlier
 * worksheet of the same file) gets a number.
 */
export function namesAfterAdding(inFile: string[], inWorkbook: string[]): string[] {
  const taken = [...inWorkbook];
  return inFile.map((n) => {
    const name = uniqueSheetName(n, taken);
    taken.push(name);
    return name;
  });
}
