import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type InputHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const inputVariants = cva(
  'block w-full rounded-lg border bg-white text-neutral-950 placeholder:text-neutral-400 shadow-xs transition-shadow duration-150 ease-standard focus-visible:outline-none focus-visible:ring-4 disabled:opacity-60 disabled:cursor-not-allowed dark:bg-neutral-900 dark:text-neutral-50 dark:placeholder:text-neutral-500',
  {
    variants: {
      state: {
        default:
          'border-stone-200 focus-visible:border-indigo-500 focus-visible:ring-indigo-500/15 dark:border-neutral-800 dark:focus-visible:border-indigo-400 dark:focus-visible:ring-indigo-400/20',
        error:
          'border-rose-500 focus-visible:border-rose-500 focus-visible:ring-rose-500/15',
      },
      // Mobile floor (CLAUDE.md §9): `md` inputs hit 44 px on <lg viewports
      // so a thumb on a 375 px screen lands cleanly; desktop keeps the
      // denser 40 px rhythm. `sm` is reserved for filter widgets where the
      // compact size is intentional.
      sz: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-11 px-3.5 text-sm lg:h-10',
        lg: 'h-12 px-4 text-sm',
      },
    },
    defaultVariants: { state: 'default', sz: 'md' },
  },
);

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> &
  VariantProps<typeof inputVariants> & {
    error?: boolean;
  };

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, sz, state, error, type = 'text', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(inputVariants({ sz, state: error ? 'error' : state }), className)}
      aria-invalid={error || undefined}
      {...props}
    />
  ),
);
Input.displayName = 'Input';
