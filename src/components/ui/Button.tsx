import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost';
const styles: Record<Variant, string> = {
  primary: 'bg-navy-900 text-white hover:bg-navy-800 disabled:bg-navy-300',
  secondary: 'bg-white text-navy-900 border border-navy-200 hover:bg-navy-50 disabled:text-navy-300 disabled:hover:bg-white',
  ghost: 'text-navy-700 hover:bg-navy-100 disabled:text-navy-300 disabled:hover:bg-transparent',
};

export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  size = 'md',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'md' | 'sm' }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-md font-medium ${size === 'sm' ? 'h-7 gap-1 px-2.5 text-xs' : 'h-9 gap-2 px-3.5 text-sm'} transition-colors disabled:cursor-not-allowed ${styles[variant]} ${className}`}
      {...props}
    />
  );
}
