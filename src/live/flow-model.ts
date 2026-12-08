import type { FlowFile, FlowPackage, FlowReport } from '../../shared/schemas/reports.js';

export type FlowBy = 'package' | 'vendor' | 'email';
export type FileStage = 'UNTOUCHED' | 'WORKING' | 'SUBMITTED' | 'REOPENED' | 'CLOSED' | 'ACCEPTED';

export const STAGES: { key: FileStage; label: string; hint: string }[] = [
  { key: 'UNTOUCHED', label: 'Untouched', hint: 'the vendor has not entered anything' },
  { key: 'WORKING', label: 'Working', hint: 'answers saved, not yet submitted' },
  { key: 'SUBMITTED', label: 'Submitted · Admin review', hint: 'sent by the vendor, waiting for the Admin' },
  { key: 'REOPENED', label: 'Reopened', hint: 'sent back to the vendor with comments' },
  { key: 'CLOSED', label: 'All points closed', hint: 'every point is "Point closed"' },
  { key: 'ACCEPTED', label: 'Confirmed by Admin', hint: 'accepted by the Admin' },
];

export const STAGE_COLOUR: Record<FileStage, { fill: string; stroke: string; text: string }> = {
  UNTOUCHED: { fill: '#f1f5f9', stroke: '#64748b', text: '#475569' },
  WORKING: { fill: '#fef9c3', stroke: '#a16207', text: '#854d0e' },
  SUBMITTED: { fill: '#dbeafe', stroke: '#1d4ed8', text: '#1e40af' },
  REOPENED: { fill: '#fee2e2', stroke: '#b91c1c', text: '#991b1b' },
  CLOSED: { fill: '#dcfce7', stroke: '#15803d', text: '#166534' },
  ACCEPTED: { fill: '#dcfce7', stroke: '#15803d', text: '#166534' },
};

/** Where one vendor file stands, from what is stored. A file with every review point closed counts as closed. */
export function stageOf(f: FlowFile, points: number): FileStage {
  if (f.status === 'ACCEPTED') return 'ACCEPTED';
  if (points > 0 && f.closed >= points) return 'CLOSED';
  if (f.status === 'REOPENED') return 'REOPENED';
  if (f.status === 'SUBMITTED') return 'SUBMITTED';
  if (f.answered > 0) return 'WORKING';
  return 'UNTOUCHED';
}

export const emailsOf = (f: FlowFile): string[] => [...new Set([...(f.toEmail ? [f.toEmail] : []), ...f.ccEmails, ...f.userEmails])];

export function selectionOptions(r: FlowReport, by: FlowBy): { value: string; label: string }[] {
  const active = r.files.filter((f) => f.assignmentStatus === 'ACTIVE');
  if (by === 'package') return r.packages.map((p) => ({ value: p.id, label: `${p.code} (${p.status.toLowerCase()})` })).sort((a, b) => a.label.localeCompare(b.label));
  if (by === 'vendor') {
    const m = new Map<string, string>();
    for (const f of active) m.set(f.vendorId, `${f.vendorName} (${f.vendorCode})`);
    return [...m].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }
  return [...new Set(active.flatMap(emailsOf))].sort().map((e) => ({ value: e, label: e }));
}

export interface FlowSelection {
  packages: FlowPackage[];
  files: FlowFile[];
}

/** Everything for the chosen package, vendor or e-mail ('' = everything). Revoked allotments are left out. */
export function selectFlow(r: FlowReport, by: FlowBy, value: string): FlowSelection {
  const active = r.files.filter((f) => f.assignmentStatus === 'ACTIVE');
  const files = !value ? active : by === 'package' ? active.filter((f) => f.packageId === value) : by === 'vendor' ? active.filter((f) => f.vendorId === value) : active.filter((f) => emailsOf(f).includes(value));
  const ids = new Set(files.map((f) => f.packageId));
  const packages = !value ? r.packages : by === 'package' ? r.packages.filter((p) => p.id === value) : r.packages.filter((p) => ids.has(p.id));
  return { packages, files };
}

export const pointsOf = (r: FlowSelection, f: FlowFile): number => r.packages.find((p) => p.id === f.packageId)?.points ?? 0;

export type Tone = 'green' | 'red' | 'blue' | 'amber' | 'grey';
export interface TrainStep {
  tone: Tone;
  title: string;
  sub: string;
}
export interface TrainStates {
  working: TrainStep;
  submitted: TrainStep;
  approval: TrainStep;
  closure: TrainStep;
}

/** The four steps after "allotted vendor" for one vendor file: working, submitted, Admin approval, final closure. */
export function trainStates(f: FlowFile, points: number): TrainStates {
  const stage = stageOf(f, points);
  const done = stage === 'CLOSED' || stage === 'ACCEPTED';
  const progress = points ? `${f.closed}/${points} points closed` : '';
  const working: TrainStep = stage === 'UNTOUCHED' ? { tone: 'red', title: 'Not working', sub: 'nothing entered yet' } : { tone: 'green', title: 'Working', sub: `${f.answered} answer${f.answered === 1 ? '' : 's'} saved` };
  const submitted: TrainStep =
    stage === 'REOPENED'
      ? { tone: 'amber', title: 'Reopened', sub: `round ${f.round || 1} sent back` }
      : f.round > 0 || stage === 'SUBMITTED' || done
        ? { tone: 'green', title: 'Submitted', sub: f.round ? `round ${f.round}` : 'by the vendor' }
        : { tone: 'grey', title: 'Not submitted', sub: '' };
  const approval: TrainStep = done
    ? { tone: 'green', title: 'Approved', sub: stage === 'ACCEPTED' ? 'confirmed by Admin' : progress }
    : stage === 'SUBMITTED'
      ? { tone: 'blue', title: f.closed + f.commented > 0 ? 'Under review' : 'Awaiting review', sub: progress || 'with the Admin' }
      : stage === 'REOPENED'
        ? { tone: 'amber', title: 'Comments sent', sub: `${f.commented} comment${f.commented === 1 ? '' : 's'}` }
        : { tone: 'grey', title: 'Not yet', sub: '' };
  const closure: TrainStep = done ? { tone: 'green', title: 'Closed', sub: 'final' } : { tone: 'grey', title: 'Open', sub: progress };
  return { working, submitted, approval, closure };
}
