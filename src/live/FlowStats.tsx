import { Button } from '@/components/ui/Button';
import { CHART_COLOUR, STAGES, summarise, vendorsByStage, type Focus, type FlowSelection, type FileStage } from './flow-model';

function Donut({ counts, total }: { counts: [FileStage, number][]; total: number }) {
  const R = 52;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <svg viewBox="0 0 140 140" className="mx-auto h-36 w-36" role="img" aria-label="Vendor files by stage">
      <circle cx={70} cy={70} r={R} fill="none" stroke="#eef1f5" strokeWidth={20} />
      {total > 0 &&
        counts
          .filter(([, n]) => n > 0)
          .map(([k, n]) => {
            const len = (n / total) * C;
            const el = <circle key={k} cx={70} cy={70} r={R} fill="none" stroke={CHART_COLOUR[k]} strokeWidth={20} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} transform="rotate(-90 70 70)" />;
            offset += len;
            return el;
          })}
      <text x={70} y={68} textAnchor="middle" fontSize={26} fontWeight={800} fill="#1e2a4a">{total}</text>
      <text x={70} y={86} textAnchor="middle" fontSize={10} fill="#64748b">vendor file{total === 1 ? '' : 's'}</text>
    </svg>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : 'none yet');

/** Overall performance for the selection, or for the package / vendor clicked in the diagram. */
export function FlowStats({ scoped, focus, label, onClear }: { scoped: FlowSelection; focus: Focus | null; label: string; onClear: () => void }) {
  const s = summarise(scoped);
  const names = vendorsByStage(scoped);
  const counts = STAGES.map((st) => [st.key, s.byStage[st.key]] as [FileStage, number]);
  const done = s.byStage.CLOSED + s.byStage.ACCEPTED;
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
  const open = Math.max(0, s.points - s.closed - s.commented);
  const bar = (n: number) => `${s.points ? Math.min(100, (n / s.points) * 100) : 0}%`;
  return (
    <aside className="w-full shrink-0 rounded-xl border border-navy-100 bg-white p-3 min-[1800px]:w-80" data-testid="flow-stats" aria-label="Performance">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-navy-500">{focus ? (focus.kind === 'package' ? 'Package' : 'Vendor') : 'Overall activity'}</p>
          <p className="break-all text-sm font-extrabold text-navy-900" data-testid="flow-stats-title">{focus ? label : `${s.packages} package${s.packages === 1 ? '' : 's'} · ${s.vendors} vendor${s.vendors === 1 ? '' : 's'}`}</p>
        </div>
        {focus && (
          <Button variant="ghost" size="sm" className="shrink-0" data-testid="flow-stats-clear" onClick={onClear}>
            Show overall
          </Button>
        )}
      </div>
      {!focus && <p className="mb-2 text-[11px] text-navy-500">Click a package or a vendor in the diagram to see only its numbers.</p>}
      {s.files === 0 ? (
        <p className="rounded-lg border border-dashed border-navy-300 p-3 text-xs text-navy-500">No vendor files here yet.</p>
      ) : (
        <>
          <Donut counts={counts} total={s.files} />
          <ul className="mt-1 space-y-0.5 text-xs">
            {STAGES.map((st) => (
              <li key={st.key} className="flex items-start gap-2" data-testid={`stats-stage-${st.key}`}>
                <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: CHART_COLOUR[st.key] }} />
                <span className="min-w-0 flex-1 text-navy-700">
                  {st.label}
                  {names[st.key].length > 0 && <span className="text-navy-500"> ({names[st.key].join(', ')})</span>}
                </span>
                <span className="font-bold text-navy-900">{s.byStage[st.key]}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-navy-500">Review points</p>
            {s.points ? (
              <>
                <div className="flex h-2.5 overflow-hidden rounded-full bg-navy-100" role="img" aria-label={`${s.closed} closed, ${s.commented} with comments, ${open} open`}>
                  <div style={{ width: bar(s.closed), background: CHART_COLOUR.CLOSED }} />
                  <div style={{ width: bar(s.commented), background: CHART_COLOUR.REOPENED }} />
                </div>
                <p className="mt-1 text-[11px] text-navy-600">
                  {s.closed} closed ({pct(s.closed, s.points)}%) · {s.commented} with comments · {open} open of {s.points}
                </p>
              </>
            ) : (
              <p className="text-[11px] text-navy-500">No Admin review column yet.</p>
            )}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
            {[
              ['Files closed', `${done} of ${s.files} (${pct(done, s.files)}%)`],
              ['Not started', `${s.byStage.UNTOUCHED}`],
              ['Answers saved', `${s.answers}`],
              ['Submissions', `${s.rounds}`],
              ['Last activity', when(s.lastActivity)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-navy-50/60 px-2 py-1.5">
                <dt className="text-[10px] uppercase tracking-wide text-navy-500">{k}</dt>
                <dd className="font-bold text-navy-900">{v}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </aside>
  );
}
