// Payments page -- rich layout.
//
// Structure (top to bottom):
//   PageShell.header (sticky):
//     1. PageHeader
//     2. Hero "Today's collection" card with delta + sparkline
//     3. Sparkline KPI strip: 3 tiles, each with a 14-day sparkline behind
//        the value
//   PageShell body (scrolls):
//     - Date-grouped activity feed inside a single Card
//
// Why a separate hero card from the KPI strip: today's collection is the
// single most-asked-for number ("did I collect anything today?"). Giving it
// its own large surface respects DESIGN.md's "one primary CTA per surface"
// equivalent for KPIs -- one hero number per page, the rest are supporting.
//
// Sparklines: built on Recharts (already lazy-loaded for the dashboard pie),
// but here we render inline -- the chart is tiny (height 32 px, no axes,
// no tooltip), so the additional bundle cost vs eager-import is negligible.

import {
  Banknote,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  IndianRupee,
  MoreHorizontal,
  Smartphone,
  XCircle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageError from '../components/layout/PageError';
import PageHeader from '../components/layout/PageHeader';
import PageShell from '../components/layout/PageShell';
import {
  Avatar,
  AvatarFallback,
  Card,
  FilterBar,
  FilterChipGroup,
  SearchInput,
  Skeleton,
  SortMenu,
  initialsFromName,
  type FilterOption,
} from '../components/ui';
import type { DailyPoint } from '../components/payments/PaymentsAnalytics';

// Recharts is ~110 KB gzipped. Keep it out of the main bundle by lazy-loading
// the hero card + sparkline KPI tiles (same pattern as DashboardAnalytics).
const PaymentsAnalytics = lazy(() => import('../components/payments/PaymentsAnalytics'));
import { useAuth } from '../hooks/useAuth';
import { useHasPermission } from '../hooks/useHasPermission';
import { PERMISSIONS } from '../lib/permissions';
import { cn } from '../lib/cn';
import { listPayments } from '../lib/paymentsList';
import type { PaymentMethod, PaymentStatus, PaymentWithRefs } from '../types/models';
import { formatCurrency } from '../utils/formatters';
import { daysFromToday, formatDateIN } from '../utils/date';

type ListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; payments: PaymentWithRefs[] }
  | { kind: 'error'; message: string };

// ─── Status presentation ───────────────────────────────────────────────────

type StatusVisual = {
  label: string;
  dot: string;
  pill: string;
  icon?: LucideIcon;
};

const STATUS_VISUAL: Record<PaymentStatus, StatusVisual> = {
  paid: {
    label: 'Paid',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
    icon: CheckCircle2,
  },
  pending: {
    label: 'Pending',
    dot: 'bg-amber-500 animate-pulse',
    pill: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900',
    icon: Clock,
  },
  expired: {
    label: 'Expired',
    dot: 'bg-rose-500',
    pill: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900',
    icon: CalendarClock,
  },
  cancelled: {
    label: 'Cancelled',
    dot: 'bg-neutral-400',
    pill: 'bg-stone-100 text-neutral-700 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700',
    icon: XCircle,
  },
  failed: {
    label: 'Failed',
    dot: 'bg-rose-500',
    pill: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900',
    icon: XCircle,
  },
};

function StatusPill({ status }: { status: string }) {
  const visual =
    (Object.keys(STATUS_VISUAL) as PaymentStatus[]).includes(status as PaymentStatus)
      ? STATUS_VISUAL[status as PaymentStatus]
      : null;
  if (!visual) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-neutral-700 ring-1 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700">
        <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" />
        {status}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1',
        visual.pill,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', visual.dot)} />
      {visual.label}
    </span>
  );
}

// ─── Method presentation ───────────────────────────────────────────────────

type MethodVisual = {
  label: string;
  tile: string;
  icon: LucideIcon;
};

const METHOD_VISUAL: Record<PaymentMethod, MethodVisual> = {
  razorpay: {
    label: 'Razorpay',
    tile: 'bg-indigo-50 text-indigo-700 ring-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-900',
    icon: CreditCard,
  },
  cash: {
    label: 'Cash',
    tile: 'bg-emerald-50 text-emerald-700 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
    icon: Banknote,
  },
  upi: {
    label: 'UPI',
    tile: 'bg-sky-50 text-sky-700 ring-sky-100 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900',
    icon: Smartphone,
  },
  other: {
    label: 'Other',
    tile: 'bg-stone-100 text-neutral-700 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700',
    icon: MoreHorizontal,
  },
};

function MethodBadge({ method }: { method: string | null }) {
  if (!method) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-stone-100 px-2 py-1 text-xs font-medium text-neutral-600 ring-1 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-400 dark:ring-neutral-700">
        <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        Other
      </span>
    );
  }
  const known =
    (Object.keys(METHOD_VISUAL) as PaymentMethod[]).includes(method as PaymentMethod)
      ? METHOD_VISUAL[method as PaymentMethod]
      : null;
  if (!known) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-stone-100 px-2 py-1 text-xs font-medium text-neutral-700 ring-1 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700">
        {method}
      </span>
    );
  }
  const Icon = known.icon;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ring-1',
        known.tile,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {known.label}
    </span>
  );
}

// ─── Avatar with logo-echo gradient ────────────────────────────────────────

function MemberAvatar({ name, paid }: { name: string; paid: boolean }) {
  return (
    <Avatar
      className={cn(
        'h-10 w-10 ring-1 ring-white shadow-sm dark:ring-neutral-950',
        paid
          ? 'bg-gradient-to-br from-indigo-500 to-indigo-700'
          : 'bg-gradient-to-br from-amber-400 to-amber-600',
      )}
    >
      <AvatarFallback className="bg-transparent text-sm font-semibold text-white">
        {initialsFromName(name)}
      </AvatarFallback>
    </Avatar>
  );
}

// ─── Date helpers ──────────────────────────────────────────────────────────

function groupKeyFor(p: PaymentWithRefs): string {
  return p.paid_on ?? p.created_at.slice(0, 10);
}

function groupLabel(ymd: string): string {
  const delta = daysFromToday(ymd);
  if (delta === 0) return 'Today';
  if (delta === -1) return 'Yesterday';
  return formatDateIN(ymd);
}

function timeOfDay(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return '';
  }
}

// ─── Aggregation: KPIs + 14-day daily-revenue series ──────────────────────

function todayYMD(): string {
  return new Date().toISOString().slice(0, 10);
}

function subtractDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map((s) => Number(s));
  const t = Date.UTC(y, m - 1, d - days);
  const out = new Date(t);
  return `${out.getUTCFullYear()}-${String(out.getUTCMonth() + 1).padStart(2, '0')}-${String(out.getUTCDate()).padStart(2, '0')}`;
}

// Builds an array of 14 day-buckets ending at `today` (inclusive). Each entry
// carries the sum of paid amount_paise for that day. Days with no paid rows
// stay at 0 -- gives the sparkline a continuous x-axis.
function dailyRevenueSeries(
  payments: PaymentWithRefs[],
  endYMD: string,
  windowDays = 14,
): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    out.push({ day: subtractDays(endYMD, i), paise: 0 });
  }
  const idx = new Map(out.map((p, i) => [p.day, i]));
  for (const p of payments) {
    if (p.status !== 'paid' || !p.paid_on) continue;
    const at = idx.get(p.paid_on);
    if (at !== undefined) out[at].paise += p.amount_paise;
  }
  return out;
}

// Slices the 14-day series into method-specific sparkline series. Used by the
// per-tile sparklines so each KPI tile has its own miniature trend.
function dailySeriesByPredicate(
  payments: PaymentWithRefs[],
  endYMD: string,
  predicate: (p: PaymentWithRefs) => boolean,
  windowDays = 14,
): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    out.push({ day: subtractDays(endYMD, i), paise: 0 });
  }
  const idx = new Map(out.map((p, i) => [p.day, i]));
  for (const p of payments) {
    if (!predicate(p)) continue;
    const bucketDay = p.paid_on ?? p.created_at.slice(0, 10);
    const at = idx.get(bucketDay);
    if (at !== undefined) out[at].paise += p.amount_paise;
  }
  return out;
}

function paiseToWhole(paise: number): number {
  return Math.round(paise / 100);
}

// ─── Page ─────────────────────────────────────────────────────────────────

// ─── Filter + sort vocab ──────────────────────────────────────────────────

type StatusFilter = 'all' | PaymentStatus;
type MethodFilter = 'all' | PaymentMethod;
type SortKey = 'newest' | 'oldest' | 'amount_desc' | 'amount_asc';

const STATUS_OPTIONS: ReadonlyArray<FilterOption<StatusFilter>> = [
  { value: 'all', label: 'All' },
  { value: 'paid', label: 'Paid' },
  { value: 'pending', label: 'Pending' },
  { value: 'expired', label: 'Expired' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'failed', label: 'Failed' },
];

const METHOD_OPTIONS: ReadonlyArray<FilterOption<MethodFilter>> = [
  { value: 'all', label: 'All' },
  { value: 'razorpay', label: 'Razorpay' },
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'other', label: 'Other' },
];

const SORT_OPTIONS: ReadonlyArray<FilterOption<SortKey>> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'amount_desc', label: 'Amount: high → low' },
  { value: 'amount_asc', label: 'Amount: low → high' },
];

// Pure: takes the loaded payments + the filter knobs and returns the rows
// the activity feed should render. Stays outside the component for easier
// reasoning (no hidden dependencies on hook order).
function applyFiltersAndSort(
  payments: PaymentWithRefs[],
  status: StatusFilter,
  method: MethodFilter,
  search: string,
  sort: SortKey,
): PaymentWithRefs[] {
  const q = search.trim().toLowerCase();
  const filtered = payments.filter((p) => {
    if (status !== 'all' && p.status !== status) return false;
    if (method !== 'all' && p.method !== method) return false;
    if (q && !(p.members?.name ?? '').toLowerCase().includes(q)) return false;
    return true;
  });
  // Sort buckets:
  //   - newest/oldest sort by paid_on (paid) or created_at (other), since
  //     `paid_on` is null for pending/expired.
  //   - amount sorts are absolute on amount_paise.
  const key = (p: PaymentWithRefs) => p.paid_on ?? p.created_at.slice(0, 10);
  return filtered.slice().sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return key(a) < key(b) ? -1 : 1;
      case 'amount_desc':
        return b.amount_paise - a.amount_paise;
      case 'amount_asc':
        return a.amount_paise - b.amount_paise;
      case 'newest':
      default:
        return key(a) < key(b) ? 1 : -1;
    }
  });
}

export default function PaymentsPage() {
  const auth = useAuth();
  // CLAUDE.md §14.4: payments.viewRows is the route gate (managed by
  // <RequirePermission> in App.tsx), so by the time we reach this page
  // the user has at least viewRows. Staff additionally lacks viewTotals,
  // so the PaymentsAnalytics hero strip (today's collection + month
  // aggregates + sparklines) must hide for them while the per-row
  // activity feed stays.
  const canSeeTotals = useHasPermission(PERMISSIONS.PaymentsViewTotals);
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [methodFilter, setMethodFilter] = useState<MethodFilter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('newest');

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const result = await listPayments();
    if (!result.ok) {
      setState({ kind: 'error', message: result.error.message });
      return;
    }
    setState({ kind: 'loaded', payments: result.data });
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void load();
  }, [auth.status, load]);

  const currencyCode =
    auth.status === 'authenticated' ? auth.gym.currency ?? 'INR' : 'INR';

  // All derived series + KPI numbers live in a single useMemo so re-renders
  // don't recompute them on unrelated state changes. Cheap math, but tidy.
  const derived = useMemo(() => {
    if (state.kind !== 'loaded') return null;
    const today = todayYMD();
    const fullSeries = dailyRevenueSeries(state.payments, today, 14);
    const todayPaise = fullSeries[fullSeries.length - 1].paise;
    const yesterdayPaise = fullSeries[fullSeries.length - 2].paise;

    const monthPrefix = today.slice(0, 7);
    let collectedPaise = 0;
    let pendingPaise = 0;
    let paidCount = 0;
    for (const p of state.payments) {
      if (p.status === 'pending') {
        pendingPaise += p.amount_paise;
        continue;
      }
      if (p.status === 'paid' && p.paid_on && p.paid_on.startsWith(monthPrefix)) {
        collectedPaise += p.amount_paise;
        paidCount += 1;
      }
    }
    const avgPaise = paidCount > 0 ? Math.round(collectedPaise / paidCount) : 0;

    const collectedSeries = dailySeriesByPredicate(
      state.payments,
      today,
      (p) => p.status === 'paid',
    );
    const pendingSeries = dailySeriesByPredicate(
      state.payments,
      today,
      (p) => p.status === 'pending',
    );
    const paidCountSeries = (() => {
      // Count series: tally by-day, then express each bucket value as paise so
      // the Sparkline component (which reads `paise`) treats it uniformly.
      const buckets: DailyPoint[] = [];
      for (let i = 13; i >= 0; i--) {
        buckets.push({ day: subtractDays(today, i), paise: 0 });
      }
      const idx = new Map(buckets.map((b, i) => [b.day, i]));
      for (const p of state.payments) {
        if (p.status !== 'paid' || !p.paid_on) continue;
        const at = idx.get(p.paid_on);
        if (at !== undefined) buckets[at].paise += 1;
      }
      return buckets;
    })();

    return {
      heroSeries: fullSeries,
      todayPaise,
      yesterdayPaise,
      collectedPaise,
      pendingPaise,
      paidCount,
      avgPaise,
      collectedSeries,
      pendingSeries,
      paidCountSeries,
    };
  }, [state]);

  // Filtered + sorted view of the loaded payments. The KPI tiles above stay
  // on the FULL dataset (the operator wants "did I collect today?" answered
  // regardless of how the feed is filtered), but the activity feed reflects
  // the active filter knobs.
  const filteredAndSorted = useMemo(() => {
    if (state.kind !== 'loaded') return [];
    return applyFiltersAndSort(state.payments, statusFilter, methodFilter, search, sort);
  }, [state, statusFilter, methodFilter, search, sort]);

  // For sort modes that imply chronological grouping, group by day. For
  // amount-based sort, drop the grouping so the order is preserved (otherwise
  // the daily buckets get re-shuffled by the in-bucket order and the sort is
  // visually meaningless).
  const groups = useMemo(() => {
    const groupByDay = sort === 'newest' || sort === 'oldest';
    if (!groupByDay) {
      return filteredAndSorted.length > 0
        ? [{ key: '__flat__', label: 'Sorted by amount', rows: filteredAndSorted }]
        : [];
    }
    const buckets = new Map<string, PaymentWithRefs[]>();
    for (const p of filteredAndSorted) {
      const key = groupKeyFor(p);
      const arr = buckets.get(key);
      if (arr) arr.push(p);
      else buckets.set(key, [p]);
    }
    return Array.from(buckets.entries())
      .sort((a, b) => {
        if (sort === 'oldest') return a[0] < b[0] ? -1 : 1;
        return a[0] < b[0] ? 1 : -1;
      })
      .map(([key, rows]) => ({ key, label: groupLabel(key), rows }));
  }, [filteredAndSorted, sort]);

  if (auth.status !== 'authenticated') return null;

  const hasData = state.kind === 'loaded' && state.payments.length > 0 && derived !== null;

  // Per-chip counts -- computed off the FULL dataset, not the filtered view.
  // Showing "Pending (3)" even when status='Paid' is selected makes the
  // unfiltered distribution legible at a glance.
  const statusOpts: ReadonlyArray<FilterOption<StatusFilter>> = useMemo(() => {
    if (state.kind !== 'loaded') return STATUS_OPTIONS;
    const total = state.payments.length;
    const counts = new Map<string, number>();
    for (const p of state.payments) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
    return STATUS_OPTIONS.map((opt) => ({
      ...opt,
      count: opt.value === 'all' ? total : counts.get(opt.value) ?? 0,
    }));
  }, [state]);

  const methodOpts: ReadonlyArray<FilterOption<MethodFilter>> = useMemo(() => {
    if (state.kind !== 'loaded') return METHOD_OPTIONS;
    const total = state.payments.length;
    const counts = new Map<string, number>();
    for (const p of state.payments) {
      if (p.method) counts.set(p.method, (counts.get(p.method) ?? 0) + 1);
    }
    return METHOD_OPTIONS.map((opt) => ({
      ...opt,
      count: opt.value === 'all' ? total : counts.get(opt.value) ?? 0,
    }));
  }, [state]);

  const header = (
    <>
      <PageHeader
        title="Payments"
        description="Razorpay collections + offline cash receipts. Newest first."
      />

      {hasData && derived && (
        <div className="mt-2 space-y-4">
          {canSeeTotals && (
            <Suspense fallback={<AnalyticsFallback />}>
              <PaymentsAnalytics
                todayPaise={derived.todayPaise}
                yesterdayPaise={derived.yesterdayPaise}
                heroSeries={derived.heroSeries}
                collectedPaise={derived.collectedPaise}
                pendingPaise={derived.pendingPaise}
                paidCount={derived.paidCount}
                collectedSeries={derived.collectedSeries}
                pendingSeries={derived.pendingSeries}
                paidCountSeries={derived.paidCountSeries}
                currencyCode={currencyCode}
              />
            </Suspense>
          )}
          <FilterBar>
            <FilterChipGroup
              label="Status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={statusOpts}
            />
            <FilterChipGroup
              label="Method"
              value={methodFilter}
              onChange={setMethodFilter}
              options={methodOpts}
            />
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search by member name"
              ariaLabel="Search payments by member name"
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
          <PageError title="Couldn't load payments" message={state.message} onRetry={load} />
        )}
        {state.kind === 'loaded' && state.payments.length === 0 && (
          <div className="p-6">
            <PageEmptyState
              icon={IndianRupee}
              title="No payments yet"
              description="Send a payment link or record a cash payment from the Members page to see entries here."
            />
          </div>
        )}
        {state.kind === 'loaded' && state.payments.length > 0 && filteredAndSorted.length === 0 && (
          <div className="p-12 text-center text-sm text-neutral-500 dark:text-neutral-400">
            No payments match the current filters.
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setMethodFilter('all');
                setSearch('');
              }}
              className="ml-2 font-medium text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-400"
            >
              Reset filters
            </button>
          </div>
        )}
        {state.kind === 'loaded' && state.payments.length > 0 && filteredAndSorted.length > 0 && (
          <ul role="list" aria-label="Payments activity feed" className="divide-y divide-stone-200 dark:divide-neutral-800">
            {groups.map((group) => (
              <li key={group.key}>
                <div className="sticky top-0 z-10 flex items-center gap-3 bg-stone-50/95 px-6 py-2 text-xs font-semibold uppercase tracking-wide text-neutral-600 backdrop-blur dark:bg-neutral-950/80 dark:text-neutral-400">
                  <span>{group.label}</span>
                  <span className="h-px flex-1 bg-stone-200 dark:bg-neutral-800" aria-hidden="true" />
                  <span className="font-normal normal-case tracking-normal text-neutral-500 dark:text-neutral-500">
                    {group.rows.length} {group.rows.length === 1 ? 'payment' : 'payments'}
                  </span>
                </div>
                <ul role="list" className="divide-y divide-stone-100 dark:divide-neutral-900">
                  {group.rows.map((p) => (
                    <PaymentRow key={p.id} payment={p} currencyCode={currencyCode} />
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageShell>
  );
}

// ─── Per-payment row ──────────────────────────────────────────────────────

function PaymentRow({ payment, currencyCode }: { payment: PaymentWithRefs; currencyCode: string }) {
  const memberName = payment.members?.name ?? '—';
  const planName = payment.plans?.name ?? 'No plan';
  const amountWhole = paiseToWhole(payment.amount_paise);
  const paid = payment.status === 'paid';
  const dateSource = payment.paid_on ?? payment.created_at.slice(0, 10);

  return (
    <li className="group flex flex-wrap items-center gap-3 px-6 py-3 transition-colors hover:bg-stone-50/60 dark:hover:bg-neutral-900/40 sm:flex-nowrap">
      <MemberAvatar name={memberName} paid={paid} />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            {memberName}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
          <span className={payment.plans?.name ? '' : 'italic'}>{planName}</span>
          <span aria-hidden="true">·</span>
          <span>{formatDateIN(dateSource)}</span>
          {payment.paid_on === null && (
            <span className="text-amber-700 dark:text-amber-400">· {timeOfDay(payment.created_at)}</span>
          )}
        </div>
      </div>

      <div className="hidden sm:block">
        <MethodBadge method={payment.method} />
      </div>

      <div className="ml-auto flex flex-col items-end gap-1">
        <span className="font-mono text-sm font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
          {formatCurrency(amountWhole, payment.currency || currencyCode)}
        </span>
        <StatusPill status={payment.status} />
      </div>

      <div className="basis-full sm:hidden">
        <MethodBadge method={payment.method} />
      </div>
    </li>
  );
}

function LoadingState() {
  return (
    <div className="p-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading payments…</span>
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-3 w-1/5" />
            </div>
            <Skeleton className="h-6 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

// Skeleton-shaped placeholder while the lazy analytics chunk loads. Matches
// the final layout (hero card + 3-tile grid) so the page doesn't reflow
// when the chunk arrives.
function AnalyticsFallback() {
  return (
    <div className="space-y-4">
      <Card>
        <div className="p-6">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="mt-3 h-10 w-48" />
          <Skeleton className="mt-2 h-3 w-40" />
        </div>
      </Card>
      <section className="grid gap-4 sm:grid-cols-3" aria-hidden="true">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i}>
            <div className="p-5">
              <Skeleton className="h-9 w-9 rounded-lg" />
              <Skeleton className="mt-3 h-3 w-24" />
              <Skeleton className="mt-1 h-7 w-32" />
              <Skeleton className="mt-3 h-10 w-full" />
            </div>
          </Card>
        ))}
      </section>
    </div>
  );
}

