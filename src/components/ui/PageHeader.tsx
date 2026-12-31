import type { ReactNode } from 'react';

export function PageHeader({ title, description, actions, compact }: { title: string; description?: string; actions?: ReactNode; compact?: boolean }) {
  return (
    <div className={`${compact ? 'mb-1.5' : 'mb-4'} flex flex-wrap items-start justify-between gap-3`}>
      <div className="min-w-0 flex-[1_1_20rem]">
        <h1 className="text-xl font-semibold tracking-tight text-navy-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-navy-600">{description}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}
