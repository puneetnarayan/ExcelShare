import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(`src/live/${f}`, 'utf8');
const help = read('LiveHelpPage.tsx');

/** The Help page names buttons of other pages: if one is renamed, this test says that the help text must follow. */
describe('Help page', () => {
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
  ])('"%s" is still on the page it describes', (text, file) => {
    expect(help).toContain(text);
    expect(read(file)).toContain(text);
  });
  it('asks the server for nothing', () => {
    expect(help).not.toMatch(/adminApi|useLoad|fetch\(/);
  });
});
