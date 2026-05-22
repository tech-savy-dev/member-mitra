// Filter + sort primitives used by every list page (Payments, Reminders,
// Members, Plans). Shared shape:
//
//   <FilterBar>
//     <FilterChipGroup label="Status" value={status} onChange={setStatus} options={STATUS_OPTS} />
//     <FilterChipGroup label="Method" value={method} onChange={setMethod} options={METHOD_OPTS} />
//     <SearchInput value={q} onChange={setQ} placeholder="Search…" />
//     <SortMenu value={sort} onChange={setSort} options={SORT_OPTS} />
//   </FilterBar>
//
// Single-select chip groups only -- multiselect would force a "filters
// applied: 3" pill and a popover, which is more affordance than we need for
// short option lists. If options grow past ~5, swap to a Select.
//
// Why a primitive (vs. inlining per page): the visual vocabulary -- chip
// pill, active state, sort menu shape, search input -- is exactly the same
// across pages, and our reference quality bar (Linear, Stripe) treats this
// as a recognisable pattern. Standardising it here means a future filter
// addition on any page picks up the same look for free.

import { ChevronDown, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

// ─── FilterBar wrapper ─────────────────────────────────────────────────────

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      {children}
    </div>
  );
}

// ─── Chip group ────────────────────────────────────────────────────────────

export type FilterOption<T extends string> = {
  value: T;
  label: string;
  // Optional count badge -- e.g. "Paid (3)". Caller computes it from the
  // dataset; we just render.
  count?: number;
};

type FilterChipGroupProps<T extends string> = {
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<FilterOption<T>>;
  // Hides the inline label and renders chips only -- useful when a page has
  // two adjacent groups and the second needs less prefix noise.
  hideLabel?: boolean;
};

export function FilterChipGroup<T extends string>({
  label,
  value,
  onChange,
  options,
  hideLabel,
}: FilterChipGroupProps<T>) {
  return (
    <div className="flex items-center gap-2">
      {!hideLabel && (
        <span className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          {label}
        </span>
      )}
      <div
        role="group"
        aria-label={label}
        className="inline-flex flex-wrap items-center gap-1.5"
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={active}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                'focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/15',
                active
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700 shadow-xs dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-300'
                  : 'border-stone-200 bg-white text-neutral-700 hover:border-stone-300 hover:bg-stone-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800/60',
              )}
            >
              {opt.label}
              {typeof opt.count === 'number' && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
                    active
                      ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200'
                      : 'bg-stone-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
                  )}
                >
                  {opt.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── Sort menu (native <select> styled like a chip-trigger) ───────────────

type SortMenuProps<T extends string> = {
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<FilterOption<T>>;
  ariaLabel?: string;
};

export function SortMenu<T extends string>({
  value,
  onChange,
  options,
  ariaLabel = 'Sort by',
}: SortMenuProps<T>) {
  return (
    <label className="inline-flex items-center gap-2 text-xs">
      <span className="font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        Sort
      </span>
      <div className="relative">
        <select
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className={cn(
            'h-8 cursor-pointer appearance-none rounded-md border border-stone-200 bg-white pl-3 pr-8 text-xs font-medium text-neutral-800 shadow-xs',
            'focus:outline-none focus-visible:border-indigo-500 focus-visible:ring-4 focus-visible:ring-indigo-500/15',
            'hover:border-stone-300 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800/60',
          )}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500 dark:text-neutral-400"
          aria-hidden="true"
        />
      </div>
    </label>
  );
}

// ─── Search input (inline icon) ───────────────────────────────────────────

type SearchInputProps = {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
};

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  ariaLabel = 'Search',
}: SearchInputProps) {
  return (
    <div className="relative w-full sm:w-64">
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400 dark:text-neutral-500"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={cn(
          'h-8 w-full rounded-md border border-stone-200 bg-white pl-8 pr-3 text-xs text-neutral-950 placeholder:text-neutral-400 shadow-xs',
          'focus:outline-none focus-visible:border-indigo-500 focus-visible:ring-4 focus-visible:ring-indigo-500/15',
          'hover:border-stone-300 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-50 dark:placeholder:text-neutral-500',
        )}
      />
    </div>
  );
}
