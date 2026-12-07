import { useMemo, useRef, useState } from 'react';
import { SEARCH_COLUMNS, SEARCH_LABEL, parseSearch, type SearchKind } from '@shared/search-query';
import { Link } from '@/components/ui/AppLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/auth/AuthContext';
import { Marked, SearchField, useSearchResults, useSlashFocus } from './search-ui';

const ADMIN_KINDS: SearchKind[] = ['vendor', 'package', 'workbook', 'vendor-workbook', 'email'];

/** Full-page search: results come up as you type, one table per kind (vendors, packages, workbooks, e-mails). */
export function SearchPage() {
  const { state } = useAuth();
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseSearch(value), [value]);
  const { hits, truncated, busy, error } = useSearchResults(value, true);
  useSlashFocus(input);
  const isAdmin = state.status === 'authenticated' && state.user.role === 'ADMIN';
  const kinds: SearchKind[] = isAdmin ? ADMIN_KINDS : ['vendor-workbook'];
  const total = hits.length;

  return (
    <div data-testid="search-page">
      <PageHeader title="Search" description={isAdmin ? 'Vendors, packages, master and vendor workbooks and e-mail addresses.' : 'Your workbooks.'} />
      <div className="max-w-2xl">
        <SearchField value={value} onChange={setValue} inputRef={input} autoFocus large />
        <p className="mt-1 text-xs text-navy-500">A space between words means AND; the word OR between words means either. Shortcuts: <kbd>/</kbd> to this box, <kbd>Shift+Alt+F</kbd> to open this page.</p>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {!value.trim() && <p className="mt-4 text-sm text-navy-500">Start typing to see matches.</p>}
      {value.trim() && !busy && !error && total === 0 && <p className="mt-4 text-sm text-navy-500">No matches.</p>}
      {kinds.map((kind) => {
        const rows = hits.filter((h) => h.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} className="mt-5" data-testid={`search-${kind}`}>
            <h2 className="mb-1 text-sm font-semibold text-navy-900">{SEARCH_LABEL[kind]} <span className="font-normal text-navy-500">({rows.length})</span></h2>
            <div className="overflow-x-auto rounded-lg border border-navy-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-navy-50 text-xs text-navy-700">
                  <tr>{SEARCH_COLUMNS[kind].map((c) => <th key={c} className="px-3 py-1.5 font-semibold">{c}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((h) => (
                    <tr key={`${h.kind}-${h.id}`} className="border-t border-navy-100 hover:bg-orange-50">
                      {h.fields.map((f, i) => (
                        <td key={i} className="px-3 py-1.5 align-top">
                          {i === 0 ? <Link to={h.to}><Marked text={f} parsed={parsed} /></Link> : <Marked text={f} parsed={parsed} />}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {truncated && <p className="mt-3 text-xs text-navy-500">Showing the first 100 of each kind: add a word to narrow down.</p>}
    </div>
  );
}
