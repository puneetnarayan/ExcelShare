import { describe, expect, it } from 'vitest';
import { flowLines, type FlowBox } from '../src/components/ui/flow-lines';
import { statusFlowTone } from '../src/components/ui/flow-tones';

const box = (id: string, left: number, cy: number, more: Partial<FlowBox> = {}): FlowBox => ({ id, left, right: left + 100, cy, stroke: `#${id}`, dashed: false, ...more });

describe('lines of a diagram', () => {
  it('joins every box to the one it comes from: straight at the same height, curved otherwise', () => {
    const lines = flowLines([box('0', 0, 50), box('0.0', 140, 20), box('0.1', 140, 80, { dashed: true }), box('0.1.0', 280, 80)], null);
    expect(lines).toEqual([
      { d: 'M100,50 C120,50 120,20 140,20', stroke: '#0', dashed: false },
      { d: 'M100,50 C120,50 120,80 140,80', stroke: '#0', dashed: true },
      { d: 'M240,80 H280', stroke: '#0.1.0', dashed: false },
    ]);
  });
  it('leads the last box of every branch to the closing box', () => {
    const lines = flowLines([box('0', 0, 50), box('0.0', 140, 20), box('0.1', 140, 80)], box('end', 300, 50));
    expect(lines.slice(2).map((l) => l.d)).toEqual(['M240,20 H286 V50 H300', 'M240,80 H286 V50 H300']);
  });
  it('draws nothing to a box that is hidden (left out by the filter), and tells branch 1 from branch 10', () => {
    expect(flowLines([box('0', 0, 50)], null)).toEqual([]);
    expect(flowLines([box('0', 0, 50), box('0.1', 140, 50), box('0.10', 140, 90), box('0.10.0', 280, 90)], null)).toHaveLength(3);
  });
  it('gives a status the same colour everywhere', () => {
    expect([statusFlowTone('SUBMITTED'), statusFlowTone('REOPENED'), statusFlowTone('NOT_STARTED'), statusFlowTone(null)]).toEqual(['green', 'peach', 'grey', 'grey']);
  });
});
