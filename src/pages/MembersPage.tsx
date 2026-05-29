// Members page -- rich rows + filter/sort/search.
//
// Sticky header (PageShell.header):
//   - PageHeader with Bulk import + Add member CTAs
//   - 4-tile KPI strip: Active, Expiring (7d), Expired, Paused
//   - FilterBar: status chips, plan chips, search, sort menu
//
// Scrollable body:
//   - Card containing the filtered + sorted list of rich rows. Each row:
//     - Avatar with initials (gradient keyed to status: indigo→indigo for
//       active, amber for expiring-7d, rose for expired, neutral for paused)
//     - Member name + mono phone
//     - Plan chip with CreditCard icon
//     - Expiry display + relative hint ("in 3 days", "expired 2 days ago")
//     - Status pill with leading dot
//     - Row actions kebab (Edit / Send link / Record cash / Delete)
//
// Default sort is "Expiry urgency": expired first, then expiring this week,
// then active, then paused. The most-actionable rows live at the top --
// matches how an operator opens this page ("who needs my attention?").

import {
  BanknoteArrowUp,
  CalendarClock,
  Clock,
  CreditCard,
  MoreHorizontal,
  Pause,
  Pencil,
  Plus,
  Send,
  Trash2,
  Upload,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import CashPaymentDialog from '../components/members/CashPaymentDialog';
import MemberDeleteDialog from '../components/members/MemberDeleteDialog';
import MemberFormDialog from '../components/members/MemberFormDialog';
import SendPaymentLinkDialog from '../components/members/SendPaymentLinkDialog';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageError from '../components/layout/PageError';
import PageHeader from '../components/layout/PageHeader';
import PageShell from '../components/layout/PageShell';
import StatCard from '../components/StatCard';
import {
  Avatar,
  AvatarFallback,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FilterBar,
  FilterChipGroup,
  SearchInput,
  Skeleton,
  SortMenu,
  initialsFromName,
  type FilterOption,
} from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useHasPermission } from '../hooks/useHasPermission';
import { PERMISSIONS } from '../lib/permissions';
import { cn } from '../lib/cn';
import { bulkInsertMembers, listMembers } from '../lib/members';
import { listPlans } from '../lib/plans';
import type { NormalizedRow, ValidateContext } from '../lib/import';
import type { Member, MemberStatus, Plan } from '../types/models';
import { daysFromToday, formatDateIN, todayIN } from '../utils/date';
import { computeMemberStatus, isExpiringInDays } from '../utils/members';

// Lazy boundary: the bulk-import dialog drags papaparse + xlsx (~290 KB
// uncompressed) into its chunk. Keep it out of the main bundle.
const BulkImportDialog = lazy(() => import('../components/members/BulkImportDialog'));

type ListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; members: Member[]; plans: Plan[] }
  | { kind: 'error'; message: string };

// ─── Filter + sort vocab ──────────────────────────────────────────────────

type StatusFilter = 'all' | MemberStatus | 'expiring';
type PlanFilter = 'all' | string; // 'all' or a plan id
type SortKey = 'urgency' | 'name_asc' | 'joined_newest' | 'joined_oldest' | 'expiry_soonest';

const STATUS_OPTIONS: ReadonlyArray<FilterOption<StatusFilter>> = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'expiring', label: 'Expiring 7d' },
  { value: 'expired', label: 'Expired' },
  { value: 'paused', label: 'Paused' },
];

const SORT_OPTIONS: ReadonlyArray<FilterOption<SortKey>> = [
  { value: 'urgency', label: 'Urgency (expired first)' },
  { value: 'expiry_soonest', label: 'Expiry: soonest first' },
  { value: 'name_asc', label: 'Name: A → Z' },
  { value: 'joined_newest', label: 'Joined: newest first' },
  { value: 'joined_oldest', label: 'Joined: oldest first' },
];

const EXPIRING_WINDOW_DAYS = 7;

function urgencyRank(member: Member, todayYMD: string): number {
  // Lower = more urgent. Used by the "Urgency" sort to put rows that need
  // operator attention at the top.
  const status = computeMemberStatus(member);
  if (status === 'expired') return 0;
  if (isExpiringInDays(member, EXPIRING_WINDOW_DAYS, todayYMD)) return 1;
  if (status === 'active') return 2;
  return 3; // paused
}

function applyFiltersAndSort(
  members: Member[],
  status: StatusFilter,
  planFilter: PlanFilter,
  search: string,
  sort: SortKey,
  todayYMD: string,
): Member[] {
  const q = search.trim().toLowerCase();
  const filtered = members.filter((m) => {
    const derived = computeMemberStatus(m);
    if (status === 'expiring') {
      if (!isExpiringInDays(m, EXPIRING_WINDOW_DAYS, todayYMD)) return false;
    } else if (status !== 'all') {
      if (derived !== status) return false;
    }
    if (planFilter !== 'all') {
      if (m.plan_id !== planFilter) return false;
    }
    if (q) {
      const hit =
        m.name.toLowerCase().includes(q) || (m.phone || '').toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const sorted = filtered.slice();
  switch (sort) {
    case 'name_asc':
      sorted.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case 'joined_newest':
      sorted.sort((a, b) => (a.joined_on < b.joined_on ? 1 : -1));
      break;
    case 'joined_oldest':
      sorted.sort((a, b) => (a.joined_on < b.joined_on ? -1 : 1));
      break;
    case 'expiry_soonest':
      sorted.sort((a, b) => {
        // Nulls last.
        if (!a.current_expiry_date && !b.current_expiry_date) return 0;
        if (!a.current_expiry_date) return 1;
        if (!b.current_expiry_date) return -1;
        return a.current_expiry_date < b.current_expiry_date ? -1 : 1;
      });
      break;
    case 'urgency':
    default: {
      sorted.sort((a, b) => {
        const ra = urgencyRank(a, todayYMD);
        const rb = urgencyRank(b, todayYMD);
        if (ra !== rb) return ra - rb;
        // Within the same bucket, soonest expiry first.
        if (!a.current_expiry_date && !b.current_expiry_date) return a.name.localeCompare(b.name);
        if (!a.current_expiry_date) return 1;
        if (!b.current_expiry_date) return -1;
        return a.current_expiry_date < b.current_expiry_date ? -1 : 1;
      });
      break;
    }
  }
  return sorted;
}

// ─── Status visuals ────────────────────────────────────────────────────────

const STATUS_VISUAL: Record<MemberStatus, { label: string; dot: string; pill: string }> = {
  active: {
    label: 'Active',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
  },
  expired: {
    label: 'Expired',
    dot: 'bg-rose-500',
    pill: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900',
  },
  paused: {
    label: 'Paused',
    dot: 'bg-neutral-400',
    pill: 'bg-stone-100 text-neutral-700 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700',
  },
};

function StatusPill({ member }: { member: Member }) {
  const status = computeMemberStatus(member);
  const v = STATUS_VISUAL[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1',
        v.pill,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', v.dot)} />
      {v.label}
    </span>
  );
}

// Avatar gradient picked from the member's derived status + expiry-urgency.
// Active + expiring-soon gets the brand indigo→amber gradient (echoes the
// logo) so the most-actionable rows visually pop.
function memberAvatarGradient(member: Member, todayYMD: string): string {
  const status = computeMemberStatus(member);
  if (status === 'expired') return 'bg-gradient-to-br from-rose-400 to-rose-600';
  if (status === 'paused') return 'bg-gradient-to-br from-neutral-400 to-neutral-600';
  if (isExpiringInDays(member, EXPIRING_WINDOW_DAYS, todayYMD)) {
    return 'bg-gradient-to-br from-amber-400 to-amber-600';
  }
  return 'bg-gradient-to-br from-indigo-500 to-indigo-700';
}

function relativeExpiry(ymd: string | null): { label: string; tone: 'rose' | 'amber' | 'muted' } | null {
  if (!ymd) return null;
  const delta = daysFromToday(ymd);
  if (delta === null) return null;
  if (delta < 0) {
    const days = Math.abs(delta);
    return {
      label: `expired ${days} day${days === 1 ? '' : 's'} ago`,
      tone: 'rose',
    };
  }
  if (delta === 0) return { label: 'expires today', tone: 'rose' };
  if (delta <= EXPIRING_WINDOW_DAYS) {
    return { label: `expires in ${delta} day${delta === 1 ? '' : 's'}`, tone: 'amber' };
  }
  return null; // Far-future expiries don't get a relative hint -- avoids noise.
}

function planLabel(member: Member, plansById: Map<string, Plan>): string {
  if (!member.plan_id) return 'No plan';
  const plan = plansById.get(member.plan_id);
  return plan?.name ?? 'Unknown plan';
}

// ─── Page ─────────────────────────────────────────────────────────────────

export default function MembersPage() {
  const auth = useAuth();
  // CLAUDE.md §14.4 row-action gating. Staff loses Bulk import + Delete;
  // manager keeps both. Payments actions (Send link, Record cash) are owner
  // + staff only -- manager never touches money.
  const canBulkImport = useHasPermission(PERMISSIONS.MembersBulkImport);
  const canDeleteMember = useHasPermission(PERMISSIONS.MembersDelete);
  const canSendPaymentLink = useHasPermission(PERMISSIONS.PaymentsSendLink);
  const canCollectCash = useHasPermission(PERMISSIONS.PaymentsCollectCash);
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [createOpen, setCreateOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [deleting, setDeleting] = useState<Member | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<{ member: Member; plan: Plan } | null>(null);
  const [cashTarget, setCashTarget] = useState<{ member: Member; plan: Plan } | null>(null);

  // Filter + sort + search state
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [planFilter, setPlanFilter] = useState<PlanFilter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('urgency');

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

  const plans = state.kind === 'loaded' ? state.plans : [];
  const members = state.kind === 'loaded' ? state.members : [];

  const plansById = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);

  // KPI tallies off the FULL dataset.
  const today = todayIN();
  const kpis = useMemo(() => {
    let activeCount = 0;
    let expiringCount = 0;
    let expiredCount = 0;
    let pausedCount = 0;
    for (const m of members) {
      const status = computeMemberStatus(m);
      if (status === 'active') activeCount += 1;
      if (status === 'expired') expiredCount += 1;
      if (status === 'paused') pausedCount += 1;
      if (isExpiringInDays(m, EXPIRING_WINDOW_DAYS, today)) expiringCount += 1;
    }
    return { activeCount, expiringCount, expiredCount, pausedCount };
  }, [members, today]);

  // Chip counts off the full dataset (lets the operator see how many would
  // be filtered IN before they click).
  const statusOpts: ReadonlyArray<FilterOption<StatusFilter>> = useMemo(() => {
    return STATUS_OPTIONS.map((opt) => {
      let count: number;
      switch (opt.value) {
        case 'all':
          count = members.length;
          break;
        case 'expiring':
          count = kpis.expiringCount;
          break;
        case 'active':
          count = kpis.activeCount;
          break;
        case 'expired':
          count = kpis.expiredCount;
          break;
        case 'paused':
          count = kpis.pausedCount;
          break;
      }
      return { ...opt, count };
    });
  }, [members, kpis]);

  const planOpts: ReadonlyArray<FilterOption<PlanFilter>> = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of members) {
      if (m.plan_id) counts.set(m.plan_id, (counts.get(m.plan_id) ?? 0) + 1);
    }
    return [
      { value: 'all', label: 'All', count: members.length },
      ...plans.map((p) => ({ value: p.id, label: p.name, count: counts.get(p.id) ?? 0 })),
    ];
  }, [members, plans]);

  // Filtered + sorted list -- what the body actually renders.
  const filteredAndSorted = useMemo(() => {
    return applyFiltersAndSort(members, statusFilter, planFilter, search, sort, today);
  }, [members, statusFilter, planFilter, search, sort, today]);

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

  const importCtx = useMemo<ValidateContext>(
    () => ({
      plansByName: new Map(plans.map((p) => [p.name.toLowerCase().trim(), p.id])),
      existingPhones: new Set(members.map((m) => m.phone)),
      countryCode: auth.gym.country ?? 'IN',
    }),
    [plans, members, auth.gym.country],
  );

  const handleBulkSubmit = useCallback(
    (rows: NormalizedRow[]) => bulkInsertMembers(auth.gym.id, rows),
    [auth.gym.id],
  );

  const handleBulkImported = useCallback(() => {
    void load();
  }, [load]);

  const header = (
    <>
      <PageHeader
        title="Members"
        description="Track and manage your gym's members."
        actions={
          <>
            {canBulkImport && (
              <Button variant="secondary" onClick={() => setBulkImportOpen(true)}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                Bulk import
              </Button>
            )}
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add member
            </Button>
          </>
        }
      />

      {state.kind === 'loaded' && state.members.length > 0 && (
        <div className="mt-2 space-y-4">
          <section
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
            aria-label="Members at a glance"
          >
            <StatCard
              label="Active"
              value={String(kpis.activeCount)}
              icon={UserCheck}
              tone="success"
            />
            <StatCard
              label="Expiring this week"
              value={String(kpis.expiringCount)}
              icon={CalendarClock}
              tone={kpis.expiringCount > 0 ? 'warning' : 'primary'}
            />
            <StatCard
              label="Expired"
              value={String(kpis.expiredCount)}
              icon={XCircle}
              tone={kpis.expiredCount > 0 ? 'danger' : 'primary'}
            />
            <StatCard
              label="Paused"
              value={String(kpis.pausedCount)}
              icon={Pause}
              tone="primary"
            />
          </section>

          <FilterBar>
            <FilterChipGroup
              label="Status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={statusOpts}
            />
            {plans.length > 0 && (
              <FilterChipGroup
                label="Plan"
                value={planFilter}
                onChange={setPlanFilter}
                options={planOpts}
              />
            )}
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search name or phone"
              ariaLabel="Search members by name or phone"
            />
            <SortMenu value={sort} onChange={setSort} options={SORT_OPTIONS} />
          </FilterBar>
        </div>
      )}
    </>
  );

  return (
    <PageShell header={header}>
      <Card className="overflow-hidden p-0">
        {state.kind === 'loading' && <LoadingState />}
        {state.kind === 'error' && (
          <PageError title="Couldn't load members" message={state.message} onRetry={load} />
        )}
        {state.kind === 'loaded' && state.members.length === 0 && (
          <div className="p-6">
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
          </div>
        )}
        {state.kind === 'loaded' && state.members.length > 0 && filteredAndSorted.length === 0 && (
          <div className="p-12 text-center text-sm text-neutral-500 dark:text-neutral-400">
            No members match the current filters.
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setPlanFilter('all');
                setSearch('');
              }}
              className="ml-2 font-medium text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-400"
            >
              Reset filters
            </button>
          </div>
        )}
        {state.kind === 'loaded' && state.members.length > 0 && filteredAndSorted.length > 0 && (
          <ul
            role="list"
            aria-label="Members"
            className="divide-y divide-stone-100 dark:divide-neutral-900"
          >
            {filteredAndSorted.map((m) => {
              const hasPlan = Boolean(m.plan_id) && plansById.has(m.plan_id ?? '');
              return (
                <MemberRow
                  key={m.id}
                  member={m}
                  plansById={plansById}
                  todayYMD={today}
                  hasResolvablePlan={hasPlan}
                  canDelete={canDeleteMember}
                  canSendPaymentLink={canSendPaymentLink}
                  canCollectCash={canCollectCash}
                  onEdit={setEditing}
                  onDelete={setDeleting}
                  onSendPaymentLink={(member) => {
                    const plan = member.plan_id ? plansById.get(member.plan_id) : null;
                    if (plan) setPaymentTarget({ member, plan });
                  }}
                  onRecordCashPayment={(member) => {
                    const plan = member.plan_id ? plansById.get(member.plan_id) : null;
                    if (plan) setCashTarget({ member, plan });
                  }}
                />
              );
            })}
          </ul>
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
      {paymentTarget && (
        <SendPaymentLinkDialog
          open={true}
          onOpenChange={(o) => {
            if (!o) setPaymentTarget(null);
          }}
          member={paymentTarget.member}
          plan={paymentTarget.plan}
          currencyCode={auth.gym.currency ?? 'INR'}
        />
      )}
      {cashTarget && (
        <CashPaymentDialog
          open={true}
          onOpenChange={(o) => {
            if (!o) setCashTarget(null);
          }}
          member={cashTarget.member}
          plan={cashTarget.plan}
          currencyCode={auth.gym.currency ?? 'INR'}
          onRecorded={() => void load()}
        />
      )}
      {bulkImportOpen && (
        <Suspense fallback={null}>
          <BulkImportDialog
            open={bulkImportOpen}
            onOpenChange={setBulkImportOpen}
            ctx={importCtx}
            submitImport={handleBulkSubmit}
            onImported={handleBulkImported}
          />
        </Suspense>
      )}
    </PageShell>
  );
}

// ─── Rich row ──────────────────────────────────────────────────────────────

function MemberRow({
  member,
  plansById,
  todayYMD,
  hasResolvablePlan,
  canDelete,
  canSendPaymentLink,
  canCollectCash,
  onEdit,
  onDelete,
  onSendPaymentLink,
  onRecordCashPayment,
}: {
  member: Member;
  plansById: Map<string, Plan>;
  todayYMD: string;
  hasResolvablePlan: boolean;
  canDelete: boolean;
  canSendPaymentLink: boolean;
  canCollectCash: boolean;
  onEdit: (member: Member) => void;
  onDelete: (member: Member) => void;
  onSendPaymentLink: (member: Member) => void;
  onRecordCashPayment: (member: Member) => void;
}) {
  const hasPlan = Boolean(member.plan_id);
  const label = planLabel(member, plansById);
  const expiryHint = relativeExpiry(member.current_expiry_date);
  const expiryToneClass =
    expiryHint?.tone === 'rose'
      ? 'text-rose-700 dark:text-rose-400'
      : expiryHint?.tone === 'amber'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-neutral-500 dark:text-neutral-400';

  return (
    <li className="group flex flex-wrap items-center gap-3 px-6 py-3 transition-colors hover:bg-stone-50/60 dark:hover:bg-neutral-900/40 sm:flex-nowrap">
      <Avatar
        className={cn(
          'h-10 w-10 ring-1 ring-white shadow-sm dark:ring-neutral-950',
          memberAvatarGradient(member, todayYMD),
        )}
      >
        <AvatarFallback className="bg-transparent text-sm font-semibold text-white">
          {initialsFromName(member.name)}
        </AvatarFallback>
      </Avatar>

      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-neutral-950 dark:text-neutral-50">
          {member.name}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
          <span className="font-mono">{member.phone}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1',
                hasPlan && hasResolvablePlan
                  ? 'bg-indigo-50 text-indigo-700 ring-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-900'
                  : 'bg-stone-100 text-neutral-600 italic ring-stone-200 dark:bg-neutral-800 dark:text-neutral-400 dark:ring-neutral-700',
              )}
            >
              <CreditCard className="h-3 w-3" aria-hidden="true" />
              {label}
            </span>
          </span>
        </div>
      </div>

      <div className="hidden flex-col items-end text-xs sm:flex">
        <span className="text-neutral-700 dark:text-neutral-300">
          {member.current_expiry_date ? `Expires ${formatDateIN(member.current_expiry_date)}` : 'No expiry'}
        </span>
        {expiryHint && (
          <span className={cn('mt-0.5 inline-flex items-center gap-1 font-medium', expiryToneClass)}>
            <Clock className="h-3 w-3" aria-hidden="true" />
            {expiryHint.label}
          </span>
        )}
      </div>

      <div className="ml-auto flex items-center gap-3">
        <StatusPill member={member} />
        <RowActions
          member={member}
          hasResolvablePlan={hasResolvablePlan}
          canDelete={canDelete}
          canSendPaymentLink={canSendPaymentLink}
          canCollectCash={canCollectCash}
          onEdit={onEdit}
          onDelete={onDelete}
          onSendPaymentLink={onSendPaymentLink}
          onRecordCashPayment={onRecordCashPayment}
        />
      </div>

      {/* Mobile-only expiry line under the main row. */}
      <div className="basis-full text-xs sm:hidden">
        <span className="text-neutral-700 dark:text-neutral-300">
          {member.current_expiry_date ? `Expires ${formatDateIN(member.current_expiry_date)}` : 'No expiry'}
        </span>
        {expiryHint && (
          <span className={cn('ml-1.5 font-medium', expiryToneClass)}>· {expiryHint.label}</span>
        )}
      </div>
    </li>
  );
}

function RowActions({
  member,
  hasResolvablePlan,
  canDelete,
  canSendPaymentLink,
  canCollectCash,
  onEdit,
  onDelete,
  onSendPaymentLink,
  onRecordCashPayment,
}: {
  member: Member;
  hasResolvablePlan: boolean;
  canDelete: boolean;
  canSendPaymentLink: boolean;
  canCollectCash: boolean;
  onEdit: (member: Member) => void;
  onDelete: (member: Member) => void;
  onSendPaymentLink: (member: Member) => void;
  onRecordCashPayment: (member: Member) => void;
}) {
  const canPay = hasResolvablePlan;
  // The Delete + Cash + Send-link items vanish entirely (rather than
  // appearing disabled) when the role lacks the permission -- this
  // matches CLAUDE.md §14 spirit "hidden, disabled, or read-only
  // depending on the spec" and avoids leaking the existence of
  // owner-only actions to staff. The separator above Delete is dropped
  // when Delete is hidden so the dropdown isn't dangling a divider.
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${member.name}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onEdit(member)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Edit
        </DropdownMenuItem>
        {canSendPaymentLink && (
          <DropdownMenuItem
            disabled={!canPay}
            onSelect={() => {
              if (canPay) onSendPaymentLink(member);
            }}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            Send payment link
          </DropdownMenuItem>
        )}
        {canCollectCash && (
          <DropdownMenuItem
            disabled={!canPay}
            onSelect={() => {
              if (canPay) onRecordCashPayment(member);
            }}
          >
            <BanknoteArrowUp className="h-4 w-4" aria-hidden="true" />
            Record cash payment
          </DropdownMenuItem>
        )}
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => onDelete(member)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LoadingState() {
  return (
    <div className="p-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading members…</span>
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-3 w-1/4" />
            </div>
            <Skeleton className="h-6 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

