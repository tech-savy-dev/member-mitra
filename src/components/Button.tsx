import type { ReactNode } from 'react';

type ButtonProps = {
  children: ReactNode;
  type?: 'button' | 'submit';
  variant?: 'primary' | 'secondary';
  loading?: boolean;
  disabled?: boolean;
  onClick?: () => void;
};

const variantStyles = {
  primary:
    'bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-400 focus:ring-slate-900',
  secondary:
    'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-400 focus:ring-slate-900',
} as const;

export default function Button({
  children,
  type = 'button',
  variant = 'primary',
  loading,
  disabled,
  onClick,
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`w-full min-h-[44px] inline-flex items-center justify-center px-4 py-2 rounded-lg font-medium shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed transition-colors ${variantStyles[variant]}`}
    >
      {loading ? 'Working…' : children}
    </button>
  );
}
