import type { ReactNode } from 'react';

export function Card({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-navy-100 bg-white ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between border-b border-navy-100 px-5 py-3.5">
          {title && <h2 className="text-sm font-semibold text-navy-900">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}
