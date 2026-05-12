import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  error?: boolean;
};

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, error, ...props }, ref) => (
    <textarea
      ref={ref}
      aria-invalid={error || undefined}
      className={cn(
        'block w-full min-h-24 rounded-lg border bg-white px-3.5 py-2.5 text-sm text-neutral-950 placeholder:text-neutral-400 shadow-xs transition-shadow duration-150 ease-standard focus-visible:outline-none focus-visible:ring-4 disabled:opacity-60 disabled:cursor-not-allowed dark:bg-neutral-900 dark:text-neutral-50 dark:placeholder:text-neutral-500',
        error
          ? 'border-rose-500 focus-visible:border-rose-500 focus-visible:ring-rose-500/15'
          : 'border-stone-200 focus-visible:border-indigo-500 focus-visible:ring-indigo-500/15 dark:border-neutral-800 dark:focus-visible:border-indigo-400 dark:focus-visible:ring-indigo-400/20',
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = 'Textarea';
