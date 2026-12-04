import { Button } from '@/components/ui/Button';
import { SAMPLE_GRID_COLUMNS, SAMPLE_GRID_ROWS } from '@/sample-data';

const colLetter = (i: number) => String.fromCharCode(65 + i);

/**
 * LAYOUT SHELL ONLY - not a spreadsheet engine.
 * Phase 2 replaces <table> with an evaluated grid library (see docs/spreadsheet-evaluation.md).
 * It exists to fix the page structure: toolbar, formula bar, grid, sheet tabs, status bar,
 * and the visual distinction between MASTER (read-only for vendors) and VENDOR columns.
 */
export function SheetShell({ mode }: { mode: 'admin' | 'vendor' }) {
  const vendorMode = mode === 'vendor';
  return (
    <div className="overflow-hidden rounded-lg border border-navy-100 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-navy-100 px-3 py-2">
        {['Undo', 'Redo', 'Add row', 'Add column'].map((label) => (
          <Button key={label} variant="ghost" disabled title="Available when the spreadsheet engine is added (Phase 2)">
            {label}
          </Button>
        ))}
        <span className="ml-auto text-xs text-navy-500">{vendorMode ? 'Vendor view: blue columns are yours to fill' : 'Admin view: edit master structure and content'}</span>
      </div>

      <div className="flex items-center gap-2 border-b border-navy-100 bg-navy-50/50 px-3 py-1.5 text-sm">
        <span className="w-14 rounded border border-navy-200 bg-white px-2 py-0.5 text-center text-xs text-navy-600">A1</span>
        <span className="text-navy-400">fx</span>
        <span className="text-navy-500">Selected cell value appears here</span>
      </div>

      <div className="overflow-auto" style={{ maxHeight: '55vh' }}>
        <table aria-label="Workbook preview (sample data)" className="border-collapse text-sm">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="w-10 border border-navy-100 bg-navy-100" />
              {SAMPLE_GRID_COLUMNS.map((c, i) => (
                <th key={c.id} style={{ minWidth: c.width }} className="border border-navy-100 bg-navy-50 px-2 py-1 text-left text-xs font-semibold text-navy-600">
                  <span className="mr-1.5 text-navy-400">{colLetter(i)}</span>
                  {c.header}
                  <span className={`ml-2 rounded px-1 text-[10px] font-medium ${c.owner === 'VENDOR' ? 'bg-blue-100 text-blue-800' : 'bg-navy-100 text-navy-600'}`}>
                    {c.owner === 'VENDOR' ? 'Vendor' : 'Master'}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SAMPLE_GRID_ROWS.map((row, r) => (
              <tr key={r}>
                <th scope="row" className="border border-navy-100 bg-navy-50 px-2 py-1.5 text-center text-xs font-medium text-navy-500">
                  {r + 1}
                </th>
                {row.map((cell, i) => {
                  const col = SAMPLE_GRID_COLUMNS[i]!;
                  const editable = vendorMode ? col.owner === 'VENDOR' : true;
                  return (
                    <td
                      key={col.id}
                      className={`border border-navy-100 px-2 py-1.5 ${vendorMode && col.owner === 'MASTER' ? 'bg-navy-50/60 text-navy-600' : col.owner === 'VENDOR' ? 'bg-blue-50/40' : 'bg-white'}`}
                      aria-readonly={!editable}
                    >
                      {cell}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between border-t border-navy-100 bg-navy-50/50 px-3 text-xs text-navy-600">
        <div className="flex">
          {['Technical', 'Commercial', 'Compliance'].map((name, i) => (
            <span key={name} className={`border-t-2 px-4 py-2 ${i === 0 ? 'border-navy-900 bg-white font-semibold text-navy-900' : 'border-transparent text-navy-500'}`}>
              {name}
            </span>
          ))}
        </div>
        <span>Not saved - preview only</span>
      </div>
    </div>
  );
}
