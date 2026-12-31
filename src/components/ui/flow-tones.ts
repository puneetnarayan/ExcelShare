/** Light pastel boxes of the diagrams: fill, line/border, text. The same family of colours as the Flow page. */
export const FLOW_TONES = {
  lav: { fill: '#ebe6f9', stroke: '#b9acdf', text: '#4a3f7a' },
  blue: { fill: '#e3f1f7', stroke: '#9cc9dc', text: '#2f5d70' },
  sky: { fill: '#e3ecfb', stroke: '#a3bee8', text: '#34568f' },
  green: { fill: '#dcf3e5', stroke: '#8fcda7', text: '#2f6b45' },
  red: { fill: '#fbe0e0', stroke: '#e5a3a3', text: '#8a3a3a' },
  amber: { fill: '#fdf1d5', stroke: '#e6c98a', text: '#7a5a14' },
  peach: { fill: '#fde7d6', stroke: '#eeb48c', text: '#8a4a1a' },
  mint: { fill: '#def4ef', stroke: '#92cfc0', text: '#2b655a' },
  grey: { fill: '#f0f3f7', stroke: '#c6cfda', text: '#5b6676' },
} as const;
export type FlowTone = keyof typeof FLOW_TONES;

/** The box colour of a status, the same on every page. */
export function statusFlowTone(status: string | null | undefined): FlowTone {
  switch (status) {
    case 'ACTIVE':
    case 'PUBLISHED':
    case 'ACCEPTED':
    case 'SUBMITTED':
      return 'green';
    case 'IN_PROGRESS':
    case 'DRAFT':
      return 'amber';
    case 'REOPENED':
      return 'peach';
    case 'SUSPENDED':
      return 'red';
    default:
      return 'grey';
  }
}
