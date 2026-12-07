import type { ReactNode } from 'react';

export function Card({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-navy-100 bg-white shadow-[0_1px_2px_rgb(15_23_42/0.04)] ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between border-b border-navy-100 bg-navy-50/40 px-3 py-2">
          {title && <h2 className="text-sm font-semibold text-navy-900">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}
