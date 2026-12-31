import type { ReactNode } from 'react';
import { Link } from '@/components/ui/AppLink';

/** A dashboard card that opens the related page in a new tab. Same hover/press colours as the buttons. */
export function LinkCard({ to, label, value, hint, children, testId, tone }: { /** Pastel fill, border and text of the card. */ tone?: { fill: string; stroke: string; text: string }; to: string; label: string; value?: string | number; hint?: string; children?: ReactNode; testId?: string }) {
  return (
    <Link to={to} data-plain data-testid={testId} className="card-link block rounded-lg border px-3 py-4" style={tone && { background: tone.fill, borderColor: tone.stroke, color: tone.text }} aria-label={`${label}: open details`}>
      <p className="text-xs font-medium uppercase tracking-wide opacity-70">{label}</p>
      {value !== undefined && <p className="mt-1.5 text-2xl font-semibold">{value}</p>}
      {hint && <p className="mt-0.5 text-xs opacity-70">{hint}</p>}
      {children}
    </Link>
  );
}
