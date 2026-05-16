import { CreditCard, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import PlanDeleteDialog from '../components/plans/PlanDeleteDialog';
import PlanFormDialog from '../components/plans/PlanFormDialog';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import {
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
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

function formatDuration(days: number): string {
  return `${days} day${days === 1 ? '' : 's'}`;
}

export default function PlansPage() {
  const auth = useAuth();
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [deleting, setDeleting] = useState<Plan | null>(null);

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

  return (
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
      <Card>
        {state.kind === 'loading' && <LoadingState />}
        {state.kind === 'error' && <ErrorState message={state.message} onRetry={load} />}
        {state.kind === 'loaded' && state.plans.length === 0 && (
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
        )}
        {state.kind === 'loaded' && state.plans.length > 0 && (
          <PlansListBody
            plans={state.plans}
            currencyCode={currencyCode}
            onEdit={setEditing}
            onDelete={setDeleting}
          />
        )}
      </Card>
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
    </>
  );
}

function PlansListBody({
  plans,
  currencyCode,
  onEdit,
  onDelete,
}: {
  plans: Plan[];
  currencyCode: string;
  onEdit: (plan: Plan) => void;
  onDelete: (plan: Plan) => void;
}) {
  return (
    <>
      {/* Desktop / tablet: data table */}
      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Name</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Price</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plans.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-medium text-neutral-950 dark:text-neutral-50">
                  {p.name}
                </TableCell>
                <TableCell className="text-neutral-700 dark:text-neutral-300">
                  {formatDuration(p.duration_days)}
                </TableCell>
                <TableCell className="font-medium text-neutral-950 dark:text-neutral-50 tabular-nums">
                  {formatCurrency(p.price, currencyCode)}
                </TableCell>
                <TableCell className="text-neutral-700 dark:text-neutral-300">
                  {formatDateIN(p.created_at.slice(0, 10))}
                </TableCell>
                <TableCell className="text-right">
                  <RowActions plan={p} onEdit={onEdit} onDelete={onDelete} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Mobile: stacked card list. CLAUDE.md §9 — 44 px tap targets. */}
      <ul
        className="divide-y divide-stone-200 dark:divide-neutral-800 sm:hidden"
        role="list"
        aria-label="Plans"
      >
        {plans.map((p) => (
          <li key={p.id} className="flex items-start justify-between gap-3 px-6 py-4">
            <div className="min-w-0 flex-1">
              <div className="truncate text-base font-medium text-neutral-950 dark:text-neutral-50">
                {p.name}
              </div>
              <div className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                {formatDuration(p.duration_days)} ·{' '}
                <span className="font-medium text-neutral-800 dark:text-neutral-200 tabular-nums">
                  {formatCurrency(p.price, currencyCode)}
                </span>
              </div>
              <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-500">
                Added {formatDateIN(p.created_at.slice(0, 10))}
              </div>
            </div>
            <div className="flex items-center">
              <RowActions plan={p} onEdit={onEdit} onDelete={onDelete} />
            </div>
          </li>
        ))}
      </ul>
    </>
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
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${plan.name}`}
        >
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
    <div className="p-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading plans…</span>
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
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
  );
}
