import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Combine class names with conflict resolution.
// Example: cn('p-2', condition && 'p-4') -> 'p-4'  (twMerge wins last conflict)
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
