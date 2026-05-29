import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium tracking-tight whitespace-nowrap transition-all duration-150 ease-standard disabled:pointer-events-none disabled:opacity-60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-0',
  {
    variants: {
      variant: {
        primary:
          'bg-indigo-600 text-white hover:bg-indigo-700 active:bg-indigo-800 focus-visible:ring-indigo-500/30 shadow-sm dark:bg-indigo-500 dark:hover:bg-indigo-400 dark:active:bg-indigo-300',
        secondary:
          'bg-white text-neutral-900 border border-stone-200 hover:bg-stone-50 active:bg-stone-100 focus-visible:ring-stone-300/50 shadow-xs dark:bg-neutral-900 dark:text-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800 dark:active:bg-neutral-700',
        ghost:
          'text-neutral-700 hover:bg-stone-100 active:bg-stone-200 focus-visible:ring-stone-300/50 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:active:bg-neutral-700',
        destructive:
          'bg-rose-600 text-white hover:bg-rose-700 active:bg-rose-800 focus-visible:ring-rose-500/30 shadow-sm dark:bg-rose-500 dark:hover:bg-rose-400',
      },
      // Mobile floor (CLAUDE.md §9): all interactive buttons hit 44 × 44 px
      // below the `lg` breakpoint (Tailwind ≥1024 px, matching the AppShell
      // desktop boundary). `md` + `icon` bump on mobile; `sm` stays compact
      // for in-content secondary actions where 32 px is the documented size.
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-11 px-4 text-sm lg:h-10',
        lg: 'h-12 px-5 text-sm',
        icon: 'h-11 w-11 p-0 lg:h-9 lg:w-9',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
    asChild?: boolean;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, loading, asChild, type, disabled, children, ...props },
    ref,
  ) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        // Default to type="button" so a Button inside a <form> doesn't submit
        // accidentally. Consumers explicitly opt in with type="submit".
        {...(asChild ? {} : { type: type ?? 'button' })}
        aria-busy={loading || undefined}
        disabled={asChild ? undefined : disabled || loading}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {/* Slot requires exactly one child. When asChild, forward the consumer's
            single element verbatim and skip the loading icon (loading + asChild
            isn't a supported combo). */}
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';

export { buttonVariants };
