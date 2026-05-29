// Native HTML <select> wrapped with our visual styling. Native select is the
// most reliable mobile UX (iOS pulls up the wheel picker, Android pulls up the
// dropdown). We can swap to @radix-ui/react-select later if we need richer
// content (icons in options, search, multi-select).

import { ChevronDown } from 'lucide-react';
import { forwardRef, type SelectHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & {
  error?: boolean;
};

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, error, children, ...props }, ref) => (
    <div className="relative">
      <select
        ref={ref}
        aria-invalid={error || undefined}
        className={cn(
          // Mobile floor (CLAUDE.md §9): 44 px on <lg, 40 px on lg+ -- the
          // native picker on iOS/Android wheels into the thumb zone, so the
          // tap target must match Input's `md` size.
          'block w-full appearance-none rounded-lg border bg-white py-0 pl-3.5 pr-10 h-11 lg:h-10 text-sm text-neutral-950 shadow-xs transition-shadow duration-150 ease-standard focus-visible:outline-none focus-visible:ring-4 disabled:opacity-60 disabled:cursor-not-allowed dark:bg-neutral-900 dark:text-neutral-50',
          error
            ? 'border-rose-500 focus-visible:border-rose-500 focus-visible:ring-rose-500/15'
            : 'border-stone-200 focus-visible:border-indigo-500 focus-visible:ring-indigo-500/15 dark:border-neutral-800 dark:focus-visible:border-indigo-400 dark:focus-visible:ring-indigo-400/20',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500"
        aria-hidden="true"
      />
    </div>
  ),
);
Select.displayName = 'Select';
