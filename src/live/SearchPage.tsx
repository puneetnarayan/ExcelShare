import { useEffect, useMemo, useRef, useState } from 'react';
import { SEARCH_COLUMNS, SEARCH_LABEL, parseSearch, type SearchKind } from '@shared/search-query';
import { Link } from '@/components/ui/AppLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/auth/AuthContext';
import { addRecentSearch, clearRecentSearches, loadRecentSearches } from '@/lib/recent-searches';
import { useTable } from '@/components/ui/use-table';
import { FlowTable, type FlowNode } from '@/components/ui/FlowTable';
import type { FlowTone } from '@/components/ui/flow-tones';
import { useFlowView } from './use-flow-view';
import type { SearchHit, ParsedSearch } from '@shared/search-query';
import { Marked, SearchField, useSearchResults, useSlashFocus } from './search-ui';

const KIND_TONE: Record<SearchKind, FlowTone> = { vendor: 'blue', package: 'amber', workbook: 'green', 'vendor-workbook': 'mint', email: 'sky' };

function ResultTable({ kind, rows, parsed, onOpen, flow, query }: { flow: boolean; query: string; kind: SearchKind; rows: SearchHit[]; parsed: ParsedSearch; onOpen: () => void }) {
  const cols = SEARCH_COLUMNS[kind];
  const t = useTable(`search-${kind}`, rows, cols.map((c, i) => ({ head: c, sort: (h: SearchHit) => h.fields[i] })));
  const cell = (h: SearchHit, i: number) => (i === 0 ? <Link to={h.to} onClick={onOpen}><Marked text={h.fields[0]!} parsed={parsed} /></Link> : <Marked text={h.fields[i] ?? ''} parsed={parsed} />);
  if (flow) {
    // The searched words -> each match -> what is known about it.
    const chain = (h: SearchHit, i: number): FlowNode => ({
      tone: i === 0 ? KIND_TONE[kind] : 'grey', none: !h.fields[i],
      body: i === 0 ? <p className="flow-title">{cell(h, 0)}</p> : <><p className="text-[10px] uppercase tracking-wide opacity-75">{cols[i]}</p><p className="font-semibold">{h.fields[i] ? cell(h, i) : '-'}</p></>,
      next: i + 1 < cols.length ? [chain(h, i + 1)] : [],
    });
    return (
      <FlowTable
        testId={`search-flow-${kind}`}
        t={t}
        rowKey={(h) => `${h.kind}-${h.id}`}
        cell={() => null}
        empty="No matches."
        layout={{
          cols: [{ heads: ['Search'], w: 14 }, ...cols.map((c, i) => ({ heads: [c], w: i === 0 ? 24 : 14 }))],
          share: () => ({ key: 'all', node: (n) => ({ tone: 'lav', body: <><p className="flow-title"><Marked text={query} parsed={parsed} /></p><p>{n} {n === 1 ? 'result' : 'results'}</p></> }) }),
          node: (h) => chain(h, 0),
        }}
      />
    );
  }
  return (
    <>
    {t.bar}
    <table className="w-full text-left text-sm">
      <thead className="bg-navy-50 text-xs text-navy-700">
        <tr>{cols.map((c) => t.th(c, 'px-3 py-1.5'))}</tr>
      </thead>
      <tbody>
        {t.empty(cols.length, 'No matches.')}
        {t.items.map((g) => g.kind === 'group' ? t.headerRow(g, cols.length) : ((h) => (
          <tr key={`${h.kind}-${h.id}`} className="border-t border-navy-100 hover:bg-orange-50">
            {h.fields.map((_, i) => (
              <td key={i} className="px-3 py-1.5 align-top">
                {cell(h, i)}
              </td>
            ))}
          </tr>
        ))(g.row))}
      </tbody>
    </table>
    </>
  );
}

const ADMIN_KINDS: SearchKind[] = ['vendor', 'package', 'workbook', 'vendor-workbook', 'email'];

/** Full-page search: results come up as you type, one table per kind (vendors, packages, workbooks, e-mails). */
export function SearchPage() {
  const { state } = useAuth();
  const view = useFlowView('search');
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseSearch(value), [value]);
  const { hits, truncated, busy, error } = useSearchResults(value, true);
  useSlashFocus(input);
  const [recent, setRecent] = useState<string[]>(() => loadRecentSearches());
  // A search counts as "recent" once the box has rested on it and it found something.
  useEffect(() => {
    const q = value.trim();
    if (q.length < 2 || busy || hits.length === 0) return;
    const t = window.setTimeout(() => setRecent(addRecentSearch(q)), 1200);
    return () => window.clearTimeout(t);
  }, [value, busy, hits.length]);
  const isAdmin = state.status === 'authenticated' && state.user.role === 'ADMIN';
  const kinds: SearchKind[] = isAdmin ? ADMIN_KINDS : ['vendor-workbook'];
  const total = hits.length;

  return (
    <div data-testid="search-page">
      <PageHeader title="Search" description={isAdmin ? 'Vendors, packages, master and vendor workbooks and e-mail addresses.' : 'Your workbooks.'} actions={view.toggle} />
      <div className="max-w-2xl">
        <SearchField value={value} onChange={setValue} inputRef={input} autoFocus large />
        <p className="mt-1 text-xs text-navy-500">A space between words means AND; the word OR between words means either. Shortcuts: <kbd>/</kbd> to this box, <kbd>Shift+Alt+F</kbd> to open this page.</p>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {!value.trim() && recent.length > 0 && (
        <div className="mt-4" data-testid="recent-searches">
          <div className="mb-1 flex items-center gap-3 text-xs text-navy-500">
            <span className="font-semibold text-navy-700">Recent searches</span>
            <button type="button" className="underline" data-testid="recent-clear" onClick={() => { clearRecentSearches(); setRecent([]); }}>Clear</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {recent.map((r) => (
              <button key={r} type="button" data-testid="recent-search" className="rounded-full border border-navy-200 bg-white px-3 py-1 text-sm text-navy-800 hover:bg-orange-50" onClick={() => { setValue(r); input.current?.focus(); }}>
                {r}
              </button>
            ))}
          </div>
        </div>
      )}
      {!value.trim() && <p className="mt-4 text-sm text-navy-500">Start typing to see matches.</p>}
      {value.trim() && !busy && !error && total === 0 && <p className="mt-4 text-sm text-navy-500">No matches.</p>}
      {kinds.map((kind) => {
        const rows = hits.filter((h) => h.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} className="mt-5" data-testid={`search-${kind}`}>
            <h2 className="mb-1 text-sm font-semibold text-navy-900">{SEARCH_LABEL[kind]} <span className="font-normal text-navy-500">({rows.length})</span></h2>
            <div className="overflow-x-auto rounded-lg border border-navy-200 bg-white">
              <ResultTable flow={view.flow} query={value.trim()} kind={kind} rows={rows} parsed={parsed} onOpen={() => setRecent(addRecentSearch(value))} />
            </div>
          </section>
        );
      })}
      {truncated && <p className="mt-3 text-xs text-navy-500">Showing the first 100 of each kind: add a word to narrow down.</p>}
    </div>
  );
}
