import { ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react';
import {
  forwardRef,
  type HTMLAttributes,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';
import { cn } from '../../lib/cn';

export const Table = forwardRef<HTMLTableElement, HTMLAttributes<HTMLTableElement>>(
  ({ className, ...props }, ref) => (
    <div className="relative w-full overflow-x-auto">
      <table
        ref={ref}
        className={cn('w-full caption-bottom text-sm border-collapse', className)}
        {...props}
      />
    </div>
  ),
);
Table.displayName = 'Table';

export const TableHeader = forwardRef<
  HTMLTableSectionElement,
  HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead
    ref={ref}
    className={cn(
      'bg-stone-50 border-b border-stone-200 dark:bg-neutral-950 dark:border-neutral-800',
      className,
    )}
    {...props}
  />
));
TableHeader.displayName = 'TableHeader';

export const TableBody = forwardRef<
  HTMLTableSectionElement,
  HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn('divide-y divide-stone-200 dark:divide-neutral-800', className)} {...props} />
));
TableBody.displayName = 'TableBody';

export const TableRow = forwardRef<HTMLTableRowElement, HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr
      ref={ref}
      className={cn(
        'transition-colors hover:bg-stone-50 dark:hover:bg-neutral-800/50',
        className,
      )}
      {...props}
    />
  ),
);
TableRow.displayName = 'TableRow';

export type SortDirection = 'asc' | 'desc' | null;

export type TableHeadProps = ThHTMLAttributes<HTMLTableCellElement> & {
  sortDirection?: SortDirection;
  onSort?: () => void;
};

export const TableHead = forwardRef<HTMLTableCellElement, TableHeadProps>(
  ({ className, children, sortDirection, onSort, ...props }, ref) => {
    const isSortable = typeof onSort === 'function';
    return (
      <th
        ref={ref}
        scope="col"
        aria-sort={
          sortDirection === 'asc'
            ? 'ascending'
            : sortDirection === 'desc'
              ? 'descending'
              : isSortable
                ? 'none'
                : undefined
        }
        className={cn(
          'h-10 px-4 text-left align-middle text-xs font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-400',
          isSortable && 'cursor-pointer select-none',
          className,
        )}
        onClick={isSortable ? onSort : undefined}
        {...props}
      >
        <span className="inline-flex items-center gap-1">
          {children}
          {isSortable && (
            <span className="text-neutral-400 dark:text-neutral-500">
              {sortDirection === 'asc' ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : sortDirection === 'desc' ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </span>
          )}
        </span>
      </th>
    );
  },
);
TableHead.displayName = 'TableHead';

export const TableCell = forwardRef<HTMLTableCellElement, TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <td
      ref={ref}
      className={cn('px-4 py-3 align-middle text-sm text-neutral-800 dark:text-neutral-200', className)}
      {...props}
    />
  ),
);
TableCell.displayName = 'TableCell';
