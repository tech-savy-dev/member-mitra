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
    'bg-indigo-600 text-white hover:bg-indigo-700 active:bg-indigo-800 disabled:bg-indigo-300 focus:ring-indigo-500 shadow-md shadow-indigo-200/70',
  secondary:
    'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-400 focus:ring-slate-300 shadow-sm',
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
      className={`w-full h-12 inline-flex items-center justify-center px-5 rounded-xl font-semibold tracking-tight focus:outline-none focus:ring-4 focus:ring-offset-0 disabled:cursor-not-allowed transition-all ${variantStyles[variant]}`}
    >
      {loading ? 'Working…' : children}
    </button>
  );
}
