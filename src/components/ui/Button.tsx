import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { iconFor, textOf } from './button-icons';
import { TipAbove } from './IconButton';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
/** Colours live in index.css (.btn-*): pastel at rest, dark orange on hover, darker orange while pressed. */
const styles: Record<Variant, string> = {
  primary: 'btn btn-primary',
  secondary: 'btn btn-secondary',
  ghost: 'btn btn-ghost',
  danger: 'btn btn-danger',
  link: 'btn-link',
};

/** Layout classes that belong to the whole (wrapped) icon button, not to the button element itself. */
const OUTER = /^(-?m[trblxy]?-|self-|order-|flex-1$|grow|shrink|w-full$|col-|justify-self-)/;

/**
 * Every button shows an icon (its label becomes the tooltip, shown above it) when its label has a matching icon (see button-icons.tsx).
 * Buttons that open a menu, toggle a mode, or are Sign in / Sign out keep their text. Pass `icon={false}` to keep the text of one
 * button, or `icon={...}` to choose the icon.
 */
export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  size = 'md',
  busy,
  icon,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'md' | 'sm'; busy?: boolean; icon?: ReactNode | false; ref?: Ref<HTMLButtonElement> }) {
  // A button that is working blinks softly. A label ending in "…" ("Saving…", "Assigning…") counts as working too.
  const text = textOf(props.children);
  const working = busy ?? text.endsWith('…');
  const keepsText = variant === 'link' || icon === false || props['aria-haspopup'] !== undefined || props['aria-expanded'] !== undefined || props['aria-pressed'] !== undefined;
  const label = props['aria-label'] ?? (props.title || text);
  const glyph = keepsText ? null : (icon ?? iconFor(text));
  if (!glyph) {
    const box = variant === 'link' ? '' : size === 'sm' ? 'h-6 gap-1 px-2 text-xs' : 'h-8 gap-1.5 px-3 text-sm';
    return <button type={type} aria-busy={working || undefined} className={`${styles[variant]} ${box} ${working ? 'busy-blink' : ''} ${className}`} {...props} />;
  }
  const classes = className.split(/\s+/).filter(Boolean);
  const outer = classes.filter((c) => OUTER.test(c)).join(' ');
  const inner = classes.filter((c) => !OUTER.test(c)).join(' ');
  const { children: _children, title: _title, ...rest } = props;
  void _children;
  void _title;
  const box = size === 'sm' ? 'h-6 w-6' : 'h-8 w-8';
  return (
    <span className={`inline-flex ${outer}`}>
      <TipAbove label={label}>
        <button type={type} aria-label={label} aria-busy={working || undefined} className={`${styles[variant]} ${box} ${working ? 'busy-blink' : ''} ${inner}`} {...rest}>
          <svg width={size === 'sm' ? 14 : 16} height={size === 'sm' ? 14 : 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {glyph}
          </svg>
        </button>
      </TipAbove>
    </span>
  );
}
