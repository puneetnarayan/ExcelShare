import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
/** Colours live in index.css (.btn-*): pastel at rest, dark orange on hover, darker orange while pressed. */
const styles: Record<Variant, string> = {
  primary: 'btn btn-primary',
  secondary: 'btn btn-secondary',
  ghost: 'btn btn-ghost',
  danger: 'btn btn-danger',
  link: 'btn-link',
};

export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  size = 'md',
  busy,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'md' | 'sm'; busy?: boolean }) {
  // A button that is working blinks softly. A label ending in "…" ("Saving…", "Assigning…") counts as working too.
  const working = busy ?? (typeof props.children === 'string' && props.children.endsWith('…'));
  const box = variant === 'link' ? '' : size === 'sm' ? 'h-6 gap-1 px-2 text-xs' : 'h-8 gap-1.5 px-3 text-sm';
  return <button type={type} aria-busy={working || undefined} className={`${styles[variant]} ${box} ${working ? 'busy-blink' : ''} ${className}`} {...props} />;
}
