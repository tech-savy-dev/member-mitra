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

import { CalendarRange, MoreHorizontal, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import PlanDeleteDialog from '../components/plans/PlanDeleteDialog';
import PlanFormDialog from '../components/plans/PlanFormDialog';
import PageError from '../components/layout/PageError';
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
  useToast,
  type FilterOption,
} from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useHasPermission } from '../hooks/useHasPermission';
import { PERMISSIONS } from '../lib/permissions';
import { STARTER_PLANS, createStarterPlans, listPlans } from '../lib/plans';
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
  const { toast } = useToast();
  // CLAUDE.md §14.4: only owner + manager can mutate plans. Staff sees a
  // read-only catalog -- no header CTA, no row kebab menu, no empty-state
  // CTA card. They can still browse the list because plans.view is granted
  // (they need to know which plan to assign a member to / quote a price).
  const canEdit = useHasPermission(PERMISSIONS.PlansEdit);
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [deleting, setDeleting] = useState<Plan | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [seeding, setSeeding] = useState(false);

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

  const gymId = auth.gym.id;
  const currencyCode = auth.gym.currency;

  // Re-runnable counterpart to Step 3 of the onboarding wizard. A gym that
  // hit "Skip this step" lands here with zero plans and no obvious recovery;
  // this CTA is the recovery surface. Same `createStarterPlans` helper as
  // the wizard, so seeded rows are byte-identical regardless of entry point.
  async function handleAddStarters() {
    setSeeding(true);
    const result = await createStarterPlans(gymId);
    if (!result.ok) {
      setSeeding(false);
      toast({
        variant: 'danger',
        title: "Couldn't add starter plans",
        description: result.error.message,
      });
      return;
    }
    // Refetch so the list state reflects the canonical server order rather
    // than whatever order Supabase returned from the insert + select.
    await load();
    setSeeding(false);
    toast({
      variant: 'success',
      title: `Added ${result.data.length} starter plans`,
    });
  }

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
          canEdit ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add plan
            </Button>
          ) : null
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
      {state.kind === 'error' && (
        <Card>
          <PageError title="Couldn't load plans" message={state.message} onRetry={load} />
        </Card>
      )}
      {state.kind === 'loaded' && state.plans.length === 0 && canEdit && (
        <StarterPlansEmptyState
          currencyCode={currencyCode}
          onSeed={handleAddStarters}
          onAddCustom={() => setCreateOpen(true)}
          seeding={seeding}
        />
      )}
      {state.kind === 'loaded' && state.plans.length === 0 && !canEdit && (
        // Staff-friendly empty state -- they can't add plans, so there's no
        // CTA to surface; just acknowledge the empty catalog so the page
        // doesn't render a bare card.
        <Card>
          <div className="px-6 py-12 text-center text-sm text-neutral-500 dark:text-neutral-400">
            No plans yet. Ask your gym owner to add one.
          </div>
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
                canEdit={canEdit}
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
  canEdit,
  onEdit,
  onDelete,
}: {
  plan: Plan;
  currencyCode: string;
  canEdit: boolean;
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
          {canEdit && (
            <RowActions plan={plan} onEdit={onEdit} onDelete={onDelete} />
          )}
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

// Empty-state CTA mirroring Step 3 of the onboarding wizard. Shows the same
// STARTER_PLANS preview rows + "Add starter plans" affordance, but ALSO keeps
// the "Add your own plan" escape hatch so an owner who wants custom tiers
// from the start isn't railroaded. The seed CTA is primary because most
// first-time gyms want a working catalog instantly; custom is secondary.
function StarterPlansEmptyState({
  currencyCode,
  onSeed,
  onAddCustom,
  seeding,
}: {
  currencyCode: string;
  onSeed: () => void;
  onAddCustom: () => void;
  seeding: boolean;
}) {
  return (
    <Card>
      <div className="flex flex-col items-center px-6 py-12 text-center">
        <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:ring-indigo-900">
          <Sparkles className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
          Start with our recommended plans
        </h2>
        <p className="mt-1 max-w-sm text-sm text-neutral-600 dark:text-neutral-400">
          Add Monthly, Quarterly, and Yearly tiers at typical pricing. You can
          edit prices anytime.
        </p>

        <ul className="mt-6 w-full max-w-sm space-y-2 text-left">
          {STARTER_PLANS.map((plan) => (
            <li
              key={plan.name}
              className="flex items-center justify-between rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm dark:border-neutral-800 dark:bg-neutral-900/40"
            >
              <div>
                <p className="font-medium text-neutral-900 dark:text-neutral-50">
                  {plan.name}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {plan.durationDays} days
                </p>
              </div>
              <p className="font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                {formatCurrency(plan.price, currencyCode)}
              </p>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button type="button" onClick={onSeed} loading={seeding}>
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            Add starter plans
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onAddCustom}
            disabled={seeding}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add your own plan
          </Button>
        </div>
      </div>
    </Card>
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

