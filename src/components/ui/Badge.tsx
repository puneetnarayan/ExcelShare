type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
const tones: Record<Tone, string> = {
  neutral: 'bg-navy-50 text-navy-700 ring-navy-200',
  info: 'bg-blue-50 text-blue-800 ring-blue-200',
  success: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-red-800 ring-red-200',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: string }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${tones[tone]}`}>{children}</span>;
}

/** Maps workflow/status strings to a tone so every table colours them identically. */
export function statusTone(status: string): Tone {
  switch (status) {
    case 'ACTIVE':
    case 'PUBLISHED':
    case 'ACCEPTED':
      return 'success';
    case 'SUBMITTED':
    case 'IN_PROGRESS':
      return 'info';
    case 'DRAFT':
    case 'NOT_STARTED':
    case 'REOPENED':
      return 'warning';
    case 'SUSPENDED':
    case 'ARCHIVED':
      return 'danger';
    default:
      return 'neutral';
  }
}
