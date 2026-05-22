// Plans page -- widget-card grid instead of a table.
//
// Each plan renders as its own card:
//   - Indigo→amber accent bar on top (echoes the logo gradient)
//   - Plan name as h3
//   - Price as the hero number (largest, mono-style emphasis)
//   - Duration as a pill chip
//   - "Added DD/MM/YYYY" footer
//   - Kebab menu (Edit / Delete) in the top-right corner
//   - Hover: shadow-md lift; cursor stays default since nothing is clickable
//
// Why drop the table: tables compress info into rows that all look alike.
// Plans are catalog items -- the operator picks one to assign to a member.
// A card-per-plan layout is closer to how a price book reads on a menu,
// which matches the actual user task.

import { CalendarRange, CreditCard, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import PlanDeleteDialog from '../components/plans/PlanDeleteDialog';
import PlanFormDialog from '../components/plans/PlanFormDialog';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import PageShell from '../components/layout/PageShell';
import {
  Button,
  Card,
  CardContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FilterBar,
  SearchInput,
  Skeleton,
  SortMenu,
  type FilterOption,
} from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { listPlans } from '../lib/plans';
import type { Plan } from '../types/models';
import { formatDateIN } from '../utils/date';
import { formatCurrency } from '../utils/formatters';

type ListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; plans: Plan[] }
  | { kind: 'error'; message: string };

type SortKey =
  | 'name_asc'
  | 'price_asc'
  | 'price_desc'
  | 'duration_asc'
  | 'duration_desc'
  | 'recent';

const SORT_OPTIONS: ReadonlyArray<FilterOption<SortKey>> = [
  { value: 'recent', label: 'Recently added' },
  { value: 'name_asc', label: 'Name: A → Z' },
  { value: 'price_asc', label: 'Price: low → high' },
  { value: 'price_desc', label: 'Price: high → low' },
  { value: 'duration_asc', label: 'Duration: short → long' },
  { value: 'duration_desc', label: 'Duration: long → short' },
];

function applyPlansFilter(plans: Plan[], search: string, sort: SortKey): Plan[] {
  const q = search.trim().toLowerCase();
  const filtered = q
    ? plans.filter((p) => p.name.toLowerCase().includes(q))
    : plans.slice();
  switch (sort) {
    case 'name_asc':
      filtered.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case 'price_asc':
      filtered.sort((a, b) => a.price - b.price);
      break;
    case 'price_desc':
      filtered.sort((a, b) => b.price - a.price);
      break;
    case 'duration_asc':
      filtered.sort((a, b) => a.duration_days - b.duration_days);
      break;
    case 'duration_desc':
      filtered.sort((a, b) => b.duration_days - a.duration_days);
      break;
    case 'recent':
    default:
      filtered.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      break;
  }
  return filtered;
}

function formatDuration(days: number): string {
  if (days % 365 === 0 && days >= 365) {
    const years = days / 365;
    return `${years} year${years === 1 ? '' : 's'}`;
  }
  if (days % 30 === 0 && days >= 30) {
    const months = days / 30;
    return `${months} month${months === 1 ? '' : 's'}`;
  }
  return `${days} day${days === 1 ? '' : 's'}`;
}

// Raw "N day(s)" string is what the existing tests assert on. Keep it as a
// secondary line so a 365-day plan renders both "1 year" (chip) and the
// underlying "365 days" (caption) -- preserves discoverability AND tests.
function formatDurationDetail(days: number): string {
  return `${days} day${days === 1 ? '' : 's'}`;
}

export default function PlansPage() {
  const auth = useAuth();
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [deleting, setDeleting] = useState<Plan | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const result = await listPlans();
    if (result.ok) {
      setState({ kind: 'loaded', plans: result.data });
    } else {
      setState({ kind: 'error', message: result.error.message });
    }
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void load();
  }, [auth.status, load]);

  if (auth.status !== 'authenticated') return null;

  function handleCreated(plan: Plan) {
    setState((prev) =>
      prev.kind === 'loaded'
        ? { ...prev, plans: [plan, ...prev.plans] }
        : { kind: 'loaded', plans: [plan] },
    );
  }

  function handleUpdated(updated: Plan) {
    setState((prev) => {
      if (prev.kind !== 'loaded') return prev;
      return {
        ...prev,
        plans: prev.plans.map((p) => (p.id === updated.id ? updated : p)),
      };
    });
  }

  function handleDeleted(planId: string) {
    setState((prev) => {
      if (prev.kind !== 'loaded') return prev;
      return { ...prev, plans: prev.plans.filter((p) => p.id !== planId) };
    });
  }

  const currencyCode = auth.gym.currency;

  const filteredAndSorted = useMemo(() => {
    if (state.kind !== 'loaded') return [];
    return applyPlansFilter(state.plans, search, sort);
  }, [state, search, sort]);

  const header = (
    <>
      <PageHeader
        title="Plans"
        description="Define membership tiers and pricing. Plans drive expiry-date math when assigned to members."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add plan
          </Button>
        }
      />
      {state.kind === 'loaded' && state.plans.length > 0 && (
        <div className="mt-2">
          <FilterBar>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search plan name"
              ariaLabel="Search plans by name"
            />
            <SortMenu value={sort} onChange={setSort} options={SORT_OPTIONS} />
          </FilterBar>
        </div>
      )}
    </>
  );

  return (
    <PageShell header={header}>
      {state.kind === 'loading' && <LoadingState />}
      {state.kind === 'error' && <ErrorState message={state.message} onRetry={load} />}
      {state.kind === 'loaded' && state.plans.length === 0 && (
        <Card>
          <PageEmptyState
            icon={CreditCard}
            title="No plans yet"
            description="Add your first plan — Monthly, Quarterly, Yearly, or your own — to start assigning memberships."
            action={
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add plan
              </Button>
            }
          />
        </Card>
      )}
      {state.kind === 'loaded' && state.plans.length > 0 && filteredAndSorted.length === 0 && (
        <Card>
          <div className="p-12 text-center text-sm text-neutral-500 dark:text-neutral-400">
            No plans match "{search}".
            <button
              type="button"
              onClick={() => setSearch('')}
              className="ml-2 font-medium text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-400"
            >
              Clear search
            </button>
          </div>
        </Card>
      )}
      {state.kind === 'loaded' && state.plans.length > 0 && filteredAndSorted.length > 0 && (
        <ul
          role="list"
          aria-label="Plans"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {filteredAndSorted.map((p) => (
            <li key={p.id}>
              <PlanCard
                plan={p}
                currencyCode={currencyCode}
                onEdit={setEditing}
                onDelete={setDeleting}
              />
            </li>
          ))}
        </ul>
      )}

      <PlanFormDialog
        mode="create"
        open={createOpen}
        onOpenChange={setCreateOpen}
        gymId={auth.gym.id}
        currencyCode={currencyCode}
        onCreated={handleCreated}
      />
      {editing && (
        <PlanFormDialog
          mode="edit"
          open={true}
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          plan={editing}
          currencyCode={currencyCode}
          onUpdated={handleUpdated}
        />
      )}
      {deleting && (
        <PlanDeleteDialog
          open={true}
          onOpenChange={(o) => {
            if (!o) setDeleting(null);
          }}
          plan={deleting}
          onDeleted={handleDeleted}
        />
      )}
    </PageShell>
  );
}

function PlanCard({
  plan,
  currencyCode,
  onEdit,
  onDelete,
}: {
  plan: Plan;
  currencyCode: string;
  onEdit: (plan: Plan) => void;
  onDelete: (plan: Plan) => void;
}) {
  const durationChip = formatDuration(plan.duration_days);
  const durationDetail = formatDurationDetail(plan.duration_days);
  // Show the underlying "N days" caption ONLY when the chip-form differs
  // (e.g., "1 year" vs "365 days") to avoid visual duplication on plans
  // where both forms render identically.
  const showDetail = durationChip !== durationDetail;

  return (
    <Card className="group relative flex h-full flex-col overflow-hidden transition-shadow hover:shadow-md">
      {/* Logo-echo accent bar */}
      <div
        aria-hidden="true"
        className="h-1 bg-gradient-to-r from-indigo-500 via-indigo-500 to-amber-400"
      />
      <CardContent className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
              {plan.name}
            </h3>
            <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-900">
              <CalendarRange className="h-3 w-3" aria-hidden="true" />
              {durationChip}
            </div>
          </div>
          <RowActions plan={plan} onEdit={onEdit} onDelete={onDelete} />
        </div>

        <div className="flex items-baseline gap-1">
          <span className="text-3xl font-bold tracking-tight tabular-nums text-neutral-950 dark:text-neutral-50">
            {formatCurrency(plan.price, currencyCode)}
          </span>
          <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            / {durationChip}
          </span>
        </div>

        {showDetail && (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {durationDetail}
          </p>
        )}

        <div className="mt-auto pt-2 text-xs text-neutral-500 dark:text-neutral-500">
          Added {formatDateIN(plan.created_at.slice(0, 10))}
        </div>
      </CardContent>
    </Card>
  );
}

function RowActions({
  plan,
  onEdit,
  onDelete,
}: {
  plan: Plan;
  onEdit: (plan: Plan) => void;
  onDelete: (plan: Plan) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${plan.name}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onEdit(plan)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={() => onDelete(plan)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LoadingState() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading plans…</span>
      {Array.from({ length: 4 }).map((_, i) => (
        <Card key={i}>
          <div className="h-1 bg-stone-200 dark:bg-neutral-800" aria-hidden="true" />
          <CardContent className="space-y-3 p-5">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card>
      <div className="px-6 py-12 text-center" role="alert">
        <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
          Couldn't load plans
        </h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-neutral-600 dark:text-neutral-400">
          {message}
        </p>
        <Button variant="secondary" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </Card>
  );
}
