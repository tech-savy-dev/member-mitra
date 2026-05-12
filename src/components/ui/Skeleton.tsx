import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-md bg-stone-200/80 dark:bg-neutral-800',
        className,
      )}
      aria-hidden="true"
      {...props}
    />
  );
}
