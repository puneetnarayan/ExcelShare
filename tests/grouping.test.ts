import { describe, expect, it } from 'vitest';
import { addLevel, allGroupIds, buildGroups, removeLevel } from '../shared/grouping.js';
import { DEFAULT_SETTINGS, withDefaults } from '../shared/schemas/settings.js';

interface R { s: string; v: string }
const rows: R[] = [
  { s: 'Open', v: 'A' }, { s: 'Done', v: 'B' }, { s: 'Open', v: 'B' }, { s: '', v: 'A' }, { s: 'Open', v: 'A' },
];
const status = (r: R) => r.s;
const vendor = (r: R) => r.v;

describe('buildGroups', () => {
  it('returns plain rows without levels', () => {
    expect(buildGroups(rows, []).every((i) => i.kind === 'row')).toBe(true);
  });
  it('groups in first-seen order, keeps row order, labels blanks', () => {
    const out = buildGroups(rows, [status]);
    const heads = out.filter((i) => i.kind === 'group').map((g) => (g.kind === 'group' ? `${g.label}:${g.count}` : ''));
    expect(heads).toEqual(['Open:3', 'Done:1', '(blank):1']);
    expect(out).toHaveLength(8);
  });
  it('makes sub-groups and counts rows beneath', () => {
    const out = buildGroups(rows, [status, vendor]);
    const groups = out.filter((i) => i.kind === 'group');
    expect(groups.map((g) => (g.kind === 'group' ? `${g.depth}${g.label}${g.count}` : ''))).toEqual(['0Open3', '1A2', '1B1', '0Done1', '1B1', '0(blank)1', '1A1']);
  });
  it('hides rows of folded groups only', () => {
    const out = buildGroups(rows, [status], new Set(['Open']));
    expect(out.filter((i) => i.kind === 'row')).toHaveLength(2);
    expect(allGroupIds(rows, [status])).toEqual(['Open', 'Done', '(blank)']);
  });
});

describe('levels', () => {
  it('adds, moves and removes', () => {
    expect(addLevel(['a'], 'b')).toEqual(['a', 'b']);
    expect(addLevel(['a', 'b'], 'b', 0)).toEqual(['b', 'a']);
    expect(removeLevel(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('showDropTips setting', () => {
  it('is on unless it was switched off in Config', () => {
    expect(withDefaults({} as never).showDropTips).toBe(true);
    expect(withDefaults({ showDropTips: false } as never).showDropTips).toBe(false);
  });
});

describe('allowGrouping setting', () => {
  it('is on by default', () => {
    expect(DEFAULT_SETTINGS.allowGrouping).toBe(true);
    expect(withDefaults({} as never).allowGrouping).toBe(true);
    expect(withDefaults({ allowGrouping: false } as never).allowGrouping).toBe(false);
  });
});

describe('blockedTabs setting', () => {
  it('is empty by default, keeps only valid admin paths and never blocks the Dashboard or Config', () => {
    expect(DEFAULT_SETTINGS.blockedTabs).toEqual([]);
    expect(withDefaults({} as never).blockedTabs).toEqual([]);
    expect(withDefaults({ blockedTabs: ['/admin/idle', '/admin', '/admin/config', '/x', 5, '/admin/idle'] } as never).blockedTabs).toEqual(['/admin/idle']);
  });
});
