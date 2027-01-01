import { ConfirmDialog } from './editor/ConfirmDialog';
import type { SheetComparison } from './sheet-compare';

const SHOWN = 200;
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** "4 rows added, 1 row deleted" (and the same for columns). */
export function changeSummary(cmp: SheetComparison): string {
  const parts = (['row', 'column'] as const).flatMap((what) =>
    (['Added', 'Deleted', 'Moved'] as const).flatMap((change) => {
      const n = cmp.changes.filter((c) => c.what === what && c.change === change).length;
      return n ? [`${plural(n, what)} ${change.toLowerCase()}`] : [];
    }),
  );
  return `${parts.join(', ')}.`;
}

/** Flow: worksheets of the dropped file whose rows or columns are not those of the existing worksheet. Nothing happens before "Accept". */
export function RowsChangedWarning({ sheets, onAccept, onCancel }: { sheets: { name: string; newName: string; cmp: SheetComparison; hiddenColumns: boolean }[]; onAccept: () => void; onCancel: () => void }) {
  const whatChanged = sheets.every((s) => s.cmp.sameRows) ? 'Columns' : sheets.every((s) => s.cmp.sameColumns) ? 'Rows' : 'Rows or columns';
  return (
    <ConfirmDialog
      wide
      words
      title={`⚠ ${whatChanged} have changed: ${sheets.map((s) => s.name).join(', ')}`}
      cancelLabel="Go back"
      confirmLabel={sheets.length === 1 ? `Accept: make ${sheets[0]!.newName}` : `Accept: make ${sheets.length} new worksheets`}
      onConfirm={onAccept}
      onCancel={onCancel}
    >
      <div className="max-h-[60vh] space-y-4 overflow-y-auto" data-testid="rows-changed">
        {sheets.map(({ name, newName, cmp, hiddenColumns }) => {
          const addedRows = cmp.changes.filter((c) => c.what === 'row' && c.change === 'Added').length;
          const addedColumns = cmp.changes.some((c) => c.what === 'column' && c.change === 'Added');
          return (
            <section key={name} className="space-y-2">
              <p>
                The new file does not have the same {cmp.sameRows ? 'columns' : cmp.sameColumns ? 'rows' : 'rows and columns'} as the worksheet <strong>{name}</strong>. A new worksheet <strong>{newName}</strong> will be made.
              </p>
              <div className="max-h-64 overflow-y-auto rounded border border-navy-200">
                <table className="w-full border-collapse text-xs [&_td]:border [&_td]:border-navy-100 [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_th]:border [&_th]:border-navy-100 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left">
                  <thead className="sticky top-0 bg-navy-50 text-navy-900">
                    <tr><th className="w-20">Change</th><th className="w-24">{cmp.sameRows ? 'Column' : cmp.sameColumns ? 'Row' : 'Row / column'}</th><th>Text</th></tr>
                  </thead>
                  <tbody>
                    {cmp.changes.slice(0, SHOWN).map((c) => (
                      <tr key={`${c.what}${c.change}${c.at}`} className={c.change === 'Added' ? 'bg-green-100' : c.change === 'Deleted' ? 'bg-red-100 line-through' : 'bg-amber-50'}>
                        <td>{c.change}</td>
                        <td className="whitespace-nowrap">{cmp.sameRows || cmp.sameColumns ? c.at : `${c.what} ${c.at}`}</td>
                        <td className="[overflow-wrap:anywhere]">{c.text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {cmp.changes.length > SHOWN && <p className="text-xs text-navy-600">The first {SHOWN} of {cmp.changes.length} changes are listed.</p>}
              <div className="text-xs text-navy-700">
                <p><strong>{name}</strong> stays as it is, with all its comments.</p>
                <p><strong>{newName}</strong> gets every vendor&apos;s old comments for the {plural(cmp.keptRows, 'row')} that {cmp.keptRows === 1 ? 'is' : 'are'} in both.{addedRows > 0 ? ` The ${plural(addedRows, 'added row')} start${addedRows === 1 ? 's' : ''} empty.` : ''}</p>
                {hiddenColumns && addedColumns && <p className="text-amber-800">{name} has columns that are hidden from vendors. The added columns listed above will be visible to them.</p>}
              </div>
            </section>
          );
        })}
        <p className="text-xs text-navy-700">Nothing is changed until you accept.</p>
      </div>
    </ConfirmDialog>
  );
}
