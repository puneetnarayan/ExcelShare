import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(`src/live/${f}`, 'utf8');
const help = read('LiveHelpPage.tsx');

/** The Help page names buttons of other pages: if one is renamed, this test says that the help text must follow. */
describe('Help page', () => {
  it('explains every page of the Admin sidebar, and no page that is gone', () => {
    const nav = read('AppShell.tsx').match(/ADMIN_NAV: NavItem\[\] = \[([\s\S]*?)\n\];/)![1]!;
    const pages = help.match(/const PAGES[^=]*= \[([\s\S]*?)\n\];/)![1]!;
    expect([...pages.matchAll(/^ {2}\['([^']+)'/gm)].map((m) => m[1])).toEqual([...nav.matchAll(/label: '([^']+)'/g)].map((m) => m[1]));
  });
  it.each([
    ['Add department', 'LiveDepartmentsPage.tsx'],
    ['Add package', 'LiveCategoriesPage.tsx'],
    ['Upload .xlsx', 'LiveMasterWorkbooksPage.tsx'],
    ['Category', 'editor/ImportDialog.tsx'],
    ['Publish workbook', 'WorkbookEditorPage.tsx'],
    ['Add vendor', 'LiveVendorsPage.tsx'],
    ['User name', 'LiveVendorsPage.tsx'],
    ['User email', 'LiveVendorsPage.tsx'],
    ['Assign vendors', 'LiveCategoriesPage.tsx'],
    ['Add user', 'LiveVendorDetailPage.tsx'],
    ['No department', 'DepartmentDelete.tsx'],
    ['Setup guide', 'LiveSetupPage.tsx'],
    ['Vendors can edit this column', 'sheet/ConfigPanel.tsx'],
    ['Settings', 'sheet/SheetEngine.tsx'],
    ['Continue with', 'ExtraSheetsDialog.tsx'],
    ['Replace', 'ExtraSheetsDialog.tsx'],
    ['Replace is possible only on the package box', 'ExtraSheetsDialog.tsx'],
    ['Accept', 'RowsChangedWarning.tsx'],
    ['Vendor comment', '../../server/services/review-columns.ts'],
  ])('"%s" is still on the page it describes', (text, file) => {
    expect(help).toContain(text);
    expect(read(file)).toContain(text);
  });
  it('asks the server for nothing', () => {
    expect(help).not.toMatch(/adminApi|useLoad|fetch\(/);
  });
});
