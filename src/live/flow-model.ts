import { matchesSearch, parseSearch } from '../../shared/search-query.js';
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

/** When a file entered the stage it is in now (null when unknown): the day it began, not the day of its latest change. */
export function stageStart(f: FlowFile, stage: FileStage): string | null {
  switch (stage) {
    case 'UNTOUCHED': return f.assignedAt;
    case 'WORKING': return f.firstActivityAt ?? f.assignedAt;
    case 'SUBMITTED': return f.submittedAt ?? f.assignedAt;
    case 'REOPENED': return f.lastReopenedAt ?? f.submittedAt;
    default: return f.reviewedAt ?? f.lastReviewAt ?? f.submittedAt;
  }
}
/** "5 days in state", "1 day in state" or "since today" for a time an item entered its state. */
export function inStateText(from: string | null | undefined, now: number = Date.now()): string {
  const n = from ? daysBetween(from, now) : null;
  return n === null ? '' : n === 0 ? 'since today' : `${n} day${n === 1 ? '' : 's'} in state`;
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

export type Tone = 'green' | 'red' | 'blue' | 'amber' | 'orange' | 'grey';
export interface TrainStep {
  tone: Tone;
  title: string;
  sub: string;
  /** How long the file has been in this state, counted from the day the state began ("3 days in state"; "" when unknown). */
  since?: string;
}
export interface TrainStates {
  working: TrainStep;
  submitted: TrainStep;
  approval: TrainStep;
  closure: TrainStep;
}

const DAY = 86_400_000;
/** Calendar days (local time) from one ISO time to another, so something from yesterday evening is "1 day" this morning (never negative); null when either is missing. */
export function daysBetween(from: string | null, to: string | number | null): number | null {
  if (!from || to === null) return null;
  const end = typeof to === 'number' ? to : Date.parse(to);
  const start = Date.parse(from);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  const midnight = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.max(0, Math.round((midnight(end) - midnight(start)) / DAY));
}
const dayWord = (n: number) => (n === 0 ? 'same day' : `${n} day${n === 1 ? '' : 's'}`);
/** "(after 5 days)" style text; '' when the days are unknown. */
const after = (n: number | null) => (n === null ? '' : n === 0 ? ' (same day)' : ` (after ${dayWord(n)})`);

/** The four steps after "allotted vendor" for one vendor file: working, submitted, Admin approval, final closure. */
export function trainStates(f: FlowFile, points: number, now: number = Date.now()): TrainStates {
  const stage = stageOf(f, points);
  const done = stage === 'CLOSED' || stage === 'ACCEPTED';
  const progress = points ? `${f.closed}/${points} closed` : '';
  const reopened = stage === 'REOPENED';
  // The round the vendor is in now: after the Admin sent the file back it is the next one, and it is monitored again from "working".
  const round = reopened ? f.round + 1 : Math.max(1, f.round);
  const rework = round > 1;
  // Once the vendor has submitted, the work step is finished (green).
  const submittedNow = stage === 'SUBMITTED' || done;
  const startDays = daysBetween(f.assignedAt, f.firstActivityAt);
  const sinceAllotted = daysBetween(f.assignedAt, now);
  const reworkDays = daysBetween(f.lastReopenedAt, reopened ? now : f.submittedAt);
  const workDays = daysBetween(f.firstActivityAt, f.submittedAt);

  let working: TrainStep;
  if (reopened) working = { tone: 'orange', title: 'Rework', sub: `round ${round} · asked ${reworkDays === 0 ? 'today' : `${dayWord(reworkDays ?? 0)} ago`}` };
  else if (rework && stage !== 'UNTOUCHED') working = { tone: submittedNow ? 'green' : 'orange', title: submittedNow ? 'Rework done' : 'Rework', sub: `round ${round} · took ${dayWord(reworkDays ?? 0)}` };
  else if (stage === 'UNTOUCHED') working = { tone: 'red', title: 'Not working', sub: sinceAllotted === null ? 'nothing entered yet' : `none yet (${dayWord(sinceAllotted)} since allotted)` };
  else if (submittedNow) working = { tone: 'green', title: 'Worked', sub: `${f.answered} answer${f.answered === 1 ? '' : 's'} saved${after(startDays)}` };
  else working = { tone: 'amber', title: 'Working', sub: `${f.answered} answer${f.answered === 1 ? '' : 's'} saved${after(startDays)}` };

  let submitted: TrainStep;
  if (reopened) submitted = { tone: 'grey', title: 'Not re-submitted', sub: `round ${round} pending` };
  else if (f.round > 0 || stage === 'SUBMITTED' || done) {
    const d = f.round > 1 ? reworkDays : workDays;
    submitted = { tone: 'green', title: 'Submitted', sub: `round ${Math.max(1, f.round)}${d === null ? '' : f.round > 1 ? ` · ${dayWord(d)} of rework` : after(d)}` };
  } else submitted = { tone: 'grey', title: 'Not submitted', sub: '' };

  const approvedAt = stage === 'ACCEPTED' ? (f.reviewedAt ?? f.lastReviewAt) : f.lastReviewAt;
  const approveDays = daysBetween(f.submittedAt, approvedAt);
  const waiting = daysBetween(f.submittedAt, now);
  const tag = f.round > 1 ? `round ${f.round} · ` : '';
  let approval: TrainStep;
  if (done) approval = { tone: 'green', title: 'Approved', sub: `${tag}${stage === 'ACCEPTED' ? 'confirmed' : progress || 'all closed'}${after(approveDays)}` };
  else if (stage === 'SUBMITTED') approval = { tone: 'red', title: f.closed + f.commented > 0 ? 'Under review' : 'Awaiting review', sub: waiting === null ? `${tag}${progress || 'with the Admin'}` : `${tag}${progress ? `${progress} · ` : ''}waiting ${dayWord(waiting)}` };
  else if (reopened) approval = { tone: 'orange', title: 'Changes requested', sub: `${f.commented} comment${f.commented === 1 ? '' : 's'} · round ${f.round}` };
  else approval = { tone: 'grey', title: 'Not yet', sub: '' };
  const closure: TrainStep = done ? { tone: 'green', title: 'Closed', sub: 'final' } : { tone: 'grey', title: 'Open', sub: progress };

  // How long each step has been in its current state, counted from when that state BEGAN (not from the latest change).
  const inState = (from: string | null): string => {
    const n = daysBetween(from, now);
    return n === null ? '' : n === 0 ? 'since today' : `${n} day${n === 1 ? '' : 's'} in state`;
  };
  const reworking = reopened || (rework && stage !== 'UNTOUCHED');
  const approvedFrom = f.reviewedAt ?? f.lastReviewAt ?? f.submittedAt;
  working.since = inState(reworking ? (submittedNow && !reopened ? f.submittedAt : f.lastReopenedAt) : stage === 'UNTOUCHED' ? f.assignedAt : submittedNow ? f.submittedAt : (f.firstActivityAt ?? f.assignedAt));
  submitted.since = inState(reopened ? f.lastReopenedAt : f.round > 0 || stage === 'SUBMITTED' || done ? f.submittedAt : f.assignedAt);
  approval.since = inState(done ? approvedFrom : stage === 'SUBMITTED' ? f.submittedAt : reopened ? f.lastReopenedAt : f.assignedAt);
  closure.since = inState(done ? approvedFrom : (f.submittedAt ?? f.assignedAt));
  return { working, submitted, approval, closure };
}

export interface Focus {
  kind: 'package' | 'vendor';
  id: string;
}

/** The part of a selection that belongs to the clicked package or vendor (null = everything). */
export function focusSelection(sel: FlowSelection, focus: Focus | null): FlowSelection {
  if (!focus) return sel;
  const files = sel.files.filter((f) => (focus.kind === 'package' ? f.packageId === focus.id : f.vendorId === focus.id));
  const ids = new Set(files.map((f) => f.packageId));
  return { packages: focus.kind === 'package' ? sel.packages.filter((p) => p.id === focus.id) : sel.packages.filter((p) => ids.has(p.id)), files };
}

export interface FlowSummary {
  packages: number;
  vendors: number;
  files: number;
  byStage: Record<FileStage, number>;
  answers: number;
  points: number;
  closed: number;
  commented: number;
  rounds: number;
  lastActivity: string | null;
}

/** Numbers behind the charts for one selection. A file counts the points of its package. */
export function summarise(sel: FlowSelection): FlowSummary {
  const byStage: Record<FileStage, number> = { UNTOUCHED: 0, WORKING: 0, SUBMITTED: 0, REOPENED: 0, CLOSED: 0, ACCEPTED: 0 };
  let answers = 0;
  let points = 0;
  let closed = 0;
  let commented = 0;
  let rounds = 0;
  let last: string | null = null;
  for (const f of sel.files) {
    const p = pointsOf(sel, f);
    byStage[stageOf(f, p)]++;
    answers += f.answered;
    points += p;
    closed += Math.min(f.closed, p || f.closed);
    commented += f.commented;
    rounds += f.round;
    if (f.lastActivityAt && (!last || f.lastActivityAt > last)) last = f.lastActivityAt;
  }
  return { packages: sel.packages.length, vendors: new Set(sel.files.map((f) => f.vendorId)).size, files: sel.files.length, byStage, answers, points, closed, commented, rounds, lastActivity: last };
}

/** Chart colours (pastel, a little deeper than the box fills so slices stay readable). */
export const CHART_COLOUR: Record<FileStage, string> = {
  UNTOUCHED: '#d3dae4',
  WORKING: '#f2d57e',
  SUBMITTED: '#93b4e6',
  REOPENED: '#e8a4a4',
  CLOSED: '#86c9a0',
  ACCEPTED: '#5fb585',
};

/** Unique vendor names per stage, for the legend next to the chart. */
export function vendorsByStage(sel: FlowSelection): Record<FileStage, string[]> {
  const out: Record<FileStage, string[]> = { UNTOUCHED: [], WORKING: [], SUBMITTED: [], REOPENED: [], CLOSED: [], ACCEPTED: [] };
  for (const f of sel.files) {
    const list = out[stageOf(f, pointsOf(sel, f))];
    if (!list.includes(f.vendorName)) list.push(f.vendorName);
  }
  for (const k of Object.keys(out) as FileStage[]) out[k].sort((a, b) => a.localeCompare(b));
  return out;
}

/** Free-text search over a selection: package code/name, vendor code/name or any e-mail address. Empty text keeps everything. */
/** The header's "Filter this page" box applied to the flow: same words rule as elsewhere (words ANDed, OR between words for either). */
export function filterFlow(sel: FlowSelection, text: string): FlowSelection {
  const parsed = parseSearch(text);
  if (!parsed.groups.some((g) => g.length > 0)) return sel;
  const pkgHit = new Set(sel.packages.filter((p) => matchesSearch(parsed, `${p.code} ${p.name} ${p.categoryCode} ${p.categoryName} ${p.status}`)).map((p) => p.id));
  const files = sel.files.filter((f) => pkgHit.has(f.packageId) || matchesSearch(parsed, `${f.vendorCode} ${f.vendorName} ${emailsOf(f).join(' ')}`));
  const keep = new Set([...pkgHit, ...files.map((f) => f.packageId)]);
  return { packages: sel.packages.filter((p) => keep.has(p.id)), files };
}
export function searchFlow(sel: FlowSelection, text: string): FlowSelection {
  const q = text.trim().toLowerCase();
  if (!q) return sel;
  const pkgHit = new Set(sel.packages.filter((p) => `${p.code} ${p.name} ${p.categoryCode} ${p.categoryName}`.toLowerCase().includes(q)).map((p) => p.id));
  const files = sel.files.filter((f) => pkgHit.has(f.packageId) || `${f.vendorCode} ${f.vendorName} ${emailsOf(f).join(' ')}`.toLowerCase().includes(q));
  const keep = new Set([...pkgHit, ...files.map((f) => f.packageId)]);
  return { packages: sel.packages.filter((p) => keep.has(p.id)), files };
}
