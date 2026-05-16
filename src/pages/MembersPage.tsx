import { MoreHorizontal, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import MemberDeleteDialog from '../components/members/MemberDeleteDialog';
import MemberFormDialog from '../components/members/MemberFormDialog';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import {
  Badge,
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
import { listMembers } from '../lib/members';
import { listPlans } from '../lib/plans';
import type { Member, MemberStatus, Plan } from '../types/models';
import { formatDateIN } from '../utils/date';
import { computeMemberStatus } from '../utils/members';

type ListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; members: Member[]; plans: Plan[] }
  | { kind: 'error'; message: string };

const STATUS_LABEL: Record<MemberStatus, string> = {
  active: 'Active',
  expired: 'Expired',
  paused: 'Paused',
};

const STATUS_VARIANT: Record<MemberStatus, 'success' | 'danger' | 'neutral'> = {
  active: 'success',
  expired: 'danger',
  paused: 'neutral',
};

function StatusPill({ member }: { member: Member }) {
  const status = computeMemberStatus(member);
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

export default function MembersPage() {
  const auth = useAuth();
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [deleting, setDeleting] = useState<Member | null>(null);

  // Fetch members and plans in parallel. Plans feed both the list ("Plan"
  // column) and the form dialog's select. We surface a single error if
  // either fails; partial-failure UX isn't worth the complexity here.
  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const [membersResult, plansResult] = await Promise.all([listMembers(), listPlans()]);
    if (!membersResult.ok) {
      setState({ kind: 'error', message: membersResult.error.message });
      return;
    }
    if (!plansResult.ok) {
      setState({ kind: 'error', message: plansResult.error.message });
      return;
    }
    setState({ kind: 'loaded', members: membersResult.data, plans: plansResult.data });
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void load();
  }, [auth.status, load]);

  if (auth.status !== 'authenticated') return null;

  function handleCreated(member: Member) {
    setState((prev) =>
      prev.kind === 'loaded'
        ? { ...prev, members: [member, ...prev.members] }
        : { kind: 'loaded', members: [member], plans: [] },
    );
  }

  function handleUpdated(updated: Member) {
    setState((prev) => {
      if (prev.kind !== 'loaded') return prev;
      return {
        ...prev,
        members: prev.members.map((m) => (m.id === updated.id ? updated : m)),
      };
    });
  }

  function handleDeleted(memberId: string) {
    setState((prev) => {
      if (prev.kind !== 'loaded') return prev;
      return { ...prev, members: prev.members.filter((m) => m.id !== memberId) };
    });
  }

  // Lookup map id -> plan for the list rows. Tiny dataset (a handful of
  // plans per gym), so a useMemo just to skip recreating the Map per render
  // is the only real win.
  const plans = state.kind === 'loaded' ? state.plans : [];
  const plansById = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);

  return (
    <>
      <PageHeader
        title="Members"
        description="Track and manage your gym's members."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add member
          </Button>
        }
      />
      <Card>
        {state.kind === 'loading' && <LoadingState />}
        {state.kind === 'error' && <ErrorState message={state.message} onRetry={load} />}
        {state.kind === 'loaded' && state.members.length === 0 && (
          <PageEmptyState
            icon={Users}
            title="No members yet"
            description="Add your first member to start tracking memberships and reminders."
            action={
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add member
              </Button>
            }
          />
        )}
        {state.kind === 'loaded' && state.members.length > 0 && (
          <MembersListBody
            members={state.members}
            plansById={plansById}
            onEdit={setEditing}
            onDelete={setDeleting}
          />
        )}
      </Card>
      <MemberFormDialog
        mode="create"
        open={createOpen}
        onOpenChange={setCreateOpen}
        gymId={auth.gym.id}
        plans={plans}
        onCreated={handleCreated}
      />
      {editing && (
        <MemberFormDialog
          mode="edit"
          open={true}
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          member={editing}
          plans={plans}
          onUpdated={handleUpdated}
        />
      )}
      {deleting && (
        <MemberDeleteDialog
          open={true}
          onOpenChange={(o) => {
            if (!o) setDeleting(null);
          }}
          member={deleting}
          onDeleted={handleDeleted}
        />
      )}
    </>
  );
}

function planLabel(member: Member, plansById: Map<string, Plan>): string {
  if (!member.plan_id) return 'No plan';
  const plan = plansById.get(member.plan_id);
  // Plan id present but not in our lookup -> the plan was deleted (RLS SET
  // NULL hasn't propagated to a stale member row yet, or another tab dropped
  // it). Surface honestly rather than rendering an empty cell.
  return plan?.name ?? 'Unknown plan';
}

function MembersListBody({
  members,
  plansById,
  onEdit,
  onDelete,
}: {
  members: Member[];
  plansById: Map<string, Plan>;
  onEdit: (member: Member) => void;
  onDelete: (member: Member) => void;
}) {
  return (
    <>
      {/* Desktop / tablet: data table */}
      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Name</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>Expiry</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((m) => {
              const label = planLabel(m, plansById);
              const hasPlan = Boolean(m.plan_id) && plansById.has(m.plan_id ?? '');
              return (
                <TableRow key={m.id}>
                  <TableCell className="font-medium text-neutral-950 dark:text-neutral-50">
                    {m.name}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-neutral-700 dark:text-neutral-300">
                    {m.phone}
                  </TableCell>
                  <TableCell
                    className={
                      hasPlan
                        ? 'text-neutral-700 dark:text-neutral-300'
                        : 'text-neutral-500 italic dark:text-neutral-500'
                    }
                  >
                    {label}
                  </TableCell>
                  <TableCell className="text-neutral-700 dark:text-neutral-300">
                    {formatDateIN(m.joined_on)}
                  </TableCell>
                  <TableCell className="text-neutral-700 dark:text-neutral-300">
                    {formatDateIN(m.current_expiry_date)}
                  </TableCell>
                  <TableCell>
                    <StatusPill member={m} />
                  </TableCell>
                  <TableCell className="text-right">
                    <RowActions member={m} onEdit={onEdit} onDelete={onDelete} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* Mobile: stacked card list. CLAUDE.md §9 — 44 px tap targets. */}
      <ul
        className="divide-y divide-stone-200 dark:divide-neutral-800 sm:hidden"
        role="list"
        aria-label="Members"
      >
        {members.map((m) => {
          const label = planLabel(m, plansById);
          const hasPlan = Boolean(m.plan_id) && plansById.has(m.plan_id ?? '');
          return (
            <li key={m.id} className="flex items-start justify-between gap-3 px-6 py-4">
              <div className="min-w-0 flex-1">
                <div className="truncate text-base font-medium text-neutral-950 dark:text-neutral-50">
                  {m.name}
                </div>
                <div className="mt-0.5 font-mono text-xs text-neutral-600 dark:text-neutral-400">
                  {m.phone}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs">
                  <span
                    className={
                      hasPlan
                        ? 'rounded-md bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300'
                        : 'rounded-md bg-stone-100 px-1.5 py-0.5 italic text-neutral-500 dark:bg-neutral-800 dark:text-neutral-500'
                    }
                  >
                    {label}
                  </span>
                  <span className="text-neutral-500 dark:text-neutral-500">
                    · Expires {formatDateIN(m.current_expiry_date)}
                  </span>
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <StatusPill member={m} />
                <RowActions member={m} onEdit={onEdit} onDelete={onDelete} />
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function RowActions({
  member,
  onEdit,
  onDelete,
}: {
  member: Member;
  onEdit: (member: Member) => void;
  onDelete: (member: Member) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${member.name}`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onEdit(member)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={() => onDelete(member)}>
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
      <span className="sr-only">Loading members…</span>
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
        Couldn't load members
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
