// Reminders page. Mirrors the rich PaymentsPage layout: KPI strip + a
// date-grouped activity feed with type tiles, status dots, and an inline
// error banner for failed sends.
//
// Source data is unchanged (listMessageLog from 9.3). The redesign only
// changes presentation -- same DOM identifiers, same text content for the
// existing tests to find.

import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock4,
  FileText,
  Receipt,
  Send,
  XCircle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import PageShell from '../components/layout/PageShell';
import StatCard from '../components/StatCard';
import {
  Avatar,
  AvatarFallback,
  Button,
  Card,
  FilterBar,
  FilterChipGroup,
  SearchInput,
  Skeleton,
  SortMenu,
  initialsFromName,
  type FilterOption,
} from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { cn } from '../lib/cn';
import { listMessageLog } from '../lib/messageLogList';
import type { MessageLogWithRefs } from '../types/models';
import { daysFromToday, formatDateIN } from '../utils/date';

type ListState =
  | { kind: 'loading' }
  | { kind: 'loaded'; entries: MessageLogWithRefs[] }
  | { kind: 'error'; message: string };

// ─── Type presentation ─────────────────────────────────────────────────────
// message_log.type CHECK from migration 0007: 'reminder' | 'receipt' | 'daily_summary'.

type TypeVisual = {
  label: string;
  tile: string;
  icon: LucideIcon;
};

const TYPE_VISUAL: Record<string, TypeVisual> = {
  reminder: {
    label: 'Expiry reminder',
    tile: 'bg-indigo-50 text-indigo-700 ring-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-900',
    icon: Bell,
  },
  receipt: {
    label: 'Payment receipt',
    tile: 'bg-emerald-50 text-emerald-700 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
    icon: Receipt,
  },
  daily_summary: {
    label: 'Daily summary',
    tile: 'bg-amber-50 text-amber-700 ring-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900',
    icon: FileText,
  },
};

function typeLabel(type: string): string {
  return TYPE_VISUAL[type]?.label ?? type;
}

function TypeTile({ type }: { type: string }) {
  const known = TYPE_VISUAL[type];
  const Icon = known?.icon ?? ClipboardList;
  const tile = known?.tile ?? 'bg-stone-100 text-neutral-700 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700';
  return (
    <span
      className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1',
        tile,
      )}
      aria-hidden="true"
    >
      <Icon className="h-5 w-5" />
    </span>
  );
}

// ─── Status presentation ───────────────────────────────────────────────────

type StatusVisual = {
  label: string;
  dot: string;
  pill: string;
  icon: LucideIcon;
};

const STATUS_VISUAL: Record<string, StatusVisual> = {
  sent: {
    label: 'Sent',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
    icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    dot: 'bg-rose-500',
    pill: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900',
    icon: XCircle,
  },
  skipped: {
    label: 'Skipped',
    dot: 'bg-neutral-400',
    pill: 'bg-stone-100 text-neutral-700 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700',
    icon: Clock4,
  },
  queued: {
    label: 'Queued',
    dot: 'bg-amber-500 animate-pulse',
    pill: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900',
    icon: Clock4,
  },
};

function StatusPill({ status }: { status: string }) {
  const visual = STATUS_VISUAL[status];
  if (!visual) {
    const label = status.length > 0 ? status[0].toUpperCase() + status.slice(1) : status;
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-neutral-700 ring-1 ring-stone-200 dark:bg-neutral-800 dark:text-neutral-300 dark:ring-neutral-700">
        <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" />
        {label}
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

// ─── Avatar with logo-echo gradient ────────────────────────────────────────

function MemberAvatar({ name, ok }: { name: string; ok: boolean }) {
  return (
    <Avatar
      className={cn(
        'h-9 w-9 ring-1 ring-white shadow-sm dark:ring-neutral-950',
        ok
          ? 'bg-gradient-to-br from-indigo-500 to-indigo-700'
          : 'bg-gradient-to-br from-rose-400 to-rose-600',
      )}
    >
      <AvatarFallback className="bg-transparent text-xs font-semibold text-white">
        {initialsFromName(name)}
      </AvatarFallback>
    </Avatar>
  );
}

// ─── Date helpers ──────────────────────────────────────────────────────────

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

function groupKeyFor(e: MessageLogWithRefs): string {
  return e.sent_on || e.sent_at.slice(0, 10);
}

function groupLabel(ymd: string): string {
  const delta = daysFromToday(ymd);
  if (delta === 0) return 'Today';
  if (delta === -1) return 'Yesterday';
  return formatDateIN(ymd);
}

// ─── KPI computation ───────────────────────────────────────────────────────

function computeKpis(entries: MessageLogWithRefs[], todayYMD: string) {
  let sentToday = 0;
  let failedToday = 0;
  let sentTotal = 0;
  let failedTotal = 0;
  for (const e of entries) {
    const day = e.sent_on || e.sent_at.slice(0, 10);
    if (e.status === 'sent') {
      sentTotal += 1;
      if (day === todayYMD) sentToday += 1;
    } else if (e.status === 'failed') {
      failedTotal += 1;
      if (day === todayYMD) failedToday += 1;
    }
  }
  const total = sentTotal + failedTotal;
  const successRate = total === 0 ? 0 : Math.round((sentTotal / total) * 100);
  return { sentToday, failedToday, sentTotal, failedTotal, successRate, total };
}

// ─── Filter + sort vocab ──────────────────────────────────────────────────

type TypeFilter = 'all' | 'reminder' | 'receipt' | 'daily_summary';
type LogStatusFilter = 'all' | 'sent' | 'failed' | 'skipped' | 'queued';
type LogSortKey = 'newest' | 'oldest' | 'failures_first';

const TYPE_OPTIONS: ReadonlyArray<FilterOption<TypeFilter>> = [
  { value: 'all', label: 'All' },
  { value: 'reminder', label: 'Reminders' },
  { value: 'receipt', label: 'Receipts' },
  { value: 'daily_summary', label: 'Summaries' },
];

const LOG_STATUS_OPTIONS: ReadonlyArray<FilterOption<LogStatusFilter>> = [
  { value: 'all', label: 'All' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
  { value: 'skipped', label: 'Skipped' },
];

const LOG_SORT_OPTIONS: ReadonlyArray<FilterOption<LogSortKey>> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'failures_first', label: 'Failures first' },
];

function applyLogFilters(
  entries: MessageLogWithRefs[],
  type: TypeFilter,
  status: LogStatusFilter,
  search: string,
  sort: LogSortKey,
): MessageLogWithRefs[] {
  const q = search.trim().toLowerCase();
  const filtered = entries.filter((e) => {
    if (type !== 'all' && e.type !== type) return false;
    if (status !== 'all' && e.status !== status) return false;
    if (q && !(e.members?.name ?? '').toLowerCase().includes(q)) return false;
    return true;
  });
  return filtered.slice().sort((a, b) => {
    if (sort === 'failures_first') {
      const af = a.status === 'failed' ? 0 : 1;
      const bf = b.status === 'failed' ? 0 : 1;
      if (af !== bf) return af - bf;
    }
    if (sort === 'oldest') return a.sent_at < b.sent_at ? -1 : 1;
    return a.sent_at < b.sent_at ? 1 : -1;
  });
}

// ─── Page ─────────────────────────────────────────────────────────────────

export default function RemindersPage() {
  const auth = useAuth();
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<LogStatusFilter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<LogSortKey>('newest');

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const result = await listMessageLog();
    if (!result.ok) {
      setState({ kind: 'error', message: result.error.message });
      return;
    }
    setState({ kind: 'loaded', entries: result.data });
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void load();
  }, [auth.status, load]);

  if (auth.status !== 'authenticated') return null;

  const todayYMD = new Date().toISOString().slice(0, 10);
  const kpis = state.kind === 'loaded' ? computeKpis(state.entries, todayYMD) : null;

  const filteredAndSorted = useMemo(() => {
    if (state.kind !== 'loaded') return [];
    return applyLogFilters(state.entries, typeFilter, statusFilter, search, sort);
  }, [state, typeFilter, statusFilter, search, sort]);

  // Failures-first sort skips the date grouping (otherwise the operator-
  // visible order is masked by daily buckets).
  const groups = useMemo(() => {
    if (sort === 'failures_first') {
      return filteredAndSorted.length > 0
        ? [{ key: '__flat__', label: 'Failures first', rows: filteredAndSorted }]
        : [];
    }
    const buckets = new Map<string, MessageLogWithRefs[]>();
    for (const e of filteredAndSorted) {
      const key = groupKeyFor(e);
      const arr = buckets.get(key);
      if (arr) arr.push(e);
      else buckets.set(key, [e]);
    }
    return Array.from(buckets.entries())
      .sort((a, b) => {
        if (sort === 'oldest') return a[0] < b[0] ? -1 : 1;
        return a[0] < b[0] ? 1 : -1;
      })
      .map(([key, rows]) => ({ key, label: groupLabel(key), rows }));
  }, [filteredAndSorted, sort]);

  const typeOpts: ReadonlyArray<FilterOption<TypeFilter>> = useMemo(() => {
    if (state.kind !== 'loaded') return TYPE_OPTIONS;
    const counts = new Map<string, number>();
    for (const e of state.entries) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
    return TYPE_OPTIONS.map((opt) => ({
      ...opt,
      count: opt.value === 'all' ? state.entries.length : counts.get(opt.value) ?? 0,
    }));
  }, [state]);

  const statusOpts: ReadonlyArray<FilterOption<LogStatusFilter>> = useMemo(() => {
    if (state.kind !== 'loaded') return LOG_STATUS_OPTIONS;
    const counts = new Map<string, number>();
    for (const e of state.entries) counts.set(e.status, (counts.get(e.status) ?? 0) + 1);
    return LOG_STATUS_OPTIONS.map((opt) => ({
      ...opt,
      count: opt.value === 'all' ? state.entries.length : counts.get(opt.value) ?? 0,
    }));
  }, [state]);

  const header = (
    <>
      <PageHeader
        title="Reminders"
        description="WhatsApp activity log: expiry reminders, payment receipts, daily summaries. Last 200 entries."
      />

      {state.kind === 'loaded' && state.entries.length > 0 && kpis && (
        <div className="mt-2 space-y-4">
          <section
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
            aria-label="Reminders at a glance"
          >
            <StatCard label="Sent today" value={String(kpis.sentToday)} icon={Send} tone="success" />
            <StatCard
              label="Failed today"
              value={String(kpis.failedToday)}
              icon={AlertTriangle}
              tone={kpis.failedToday > 0 ? 'danger' : 'primary'}
            />
            <StatCard
              label="Success rate"
              value={`${kpis.successRate}%`}
              icon={CheckCircle2}
              tone={kpis.successRate >= 95 ? 'success' : kpis.successRate >= 80 ? 'warning' : 'danger'}
            />
            <StatCard
              label="Last 200 total"
              value={String(kpis.total)}
              icon={ClipboardList}
              tone="primary"
            />
          </section>
          <FilterBar>
            <FilterChipGroup
              label="Type"
              value={typeFilter}
              onChange={setTypeFilter}
              options={typeOpts}
            />
            <FilterChipGroup
              label="Status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={statusOpts}
            />
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search by member name"
              ariaLabel="Search reminders by member name"
            />
            <SortMenu value={sort} onChange={setSort} options={LOG_SORT_OPTIONS} />
          </FilterBar>
        </div>
      )}
    </>
  );

  return (
    <PageShell header={header}>
      <Card className="overflow-hidden p-0">
        {state.kind === 'loading' && <LoadingState />}
        {state.kind === 'error' && <ErrorState message={state.message} onRetry={load} />}
        {state.kind === 'loaded' && state.entries.length === 0 && (
          <div className="p-6">
            <PageEmptyState
              icon={Bell}
              title="No WhatsApp activity yet"
              description="Expiry reminders run daily via cron. Receipts log when payment links and cash flows fire."
            />
          </div>
        )}
        {state.kind === 'loaded' && state.entries.length > 0 && filteredAndSorted.length === 0 && (
          <div className="p-12 text-center text-sm text-neutral-500 dark:text-neutral-400">
            No reminders match the current filters.
            <button
              type="button"
              onClick={() => {
                setTypeFilter('all');
                setStatusFilter('all');
                setSearch('');
              }}
              className="ml-2 font-medium text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-400"
            >
              Reset filters
            </button>
          </div>
        )}
        {state.kind === 'loaded' && state.entries.length > 0 && filteredAndSorted.length > 0 && (
          <ul role="list" aria-label="Reminders activity feed" className="divide-y divide-stone-200 dark:divide-neutral-800">
            {groups.map((group) => (
              <li key={group.key}>
                <div className="flex items-center gap-3 bg-stone-50/80 px-6 py-2 text-xs font-semibold uppercase tracking-wide text-neutral-600 backdrop-blur dark:bg-neutral-950/60 dark:text-neutral-400">
                  <span>{group.label}</span>
                  <span className="h-px flex-1 bg-stone-200 dark:bg-neutral-800" aria-hidden="true" />
                  <span className="font-normal normal-case tracking-normal text-neutral-500 dark:text-neutral-500">
                    {group.rows.length} {group.rows.length === 1 ? 'entry' : 'entries'}
                  </span>
                </div>
                <ul role="list" className="divide-y divide-stone-100 dark:divide-neutral-900">
                  {group.rows.map((e) => (
                    <ReminderRow key={e.id} entry={e} />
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

// ─── Per-entry row ────────────────────────────────────────────────────────

function ReminderRow({ entry }: { entry: MessageLogWithRefs }) {
  const memberName = entry.members?.name ?? '—';
  const ok = entry.status === 'sent';
  const failed = entry.status === 'failed';
  return (
    <li className="group px-6 py-3 transition-colors hover:bg-stone-50/60 dark:hover:bg-neutral-900/40">
      <div className="flex items-center gap-3">
        <MemberAvatar name={memberName} ok={ok} />
        <TypeTile type={entry.type} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            {memberName}
          </div>
          <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {typeLabel(entry.type)} · <span className="font-mono">{timeOfDay(entry.sent_at)}</span>
          </div>
        </div>
        <StatusPill status={entry.status} />
      </div>
      {failed && entry.error && (
        <div
          className="mt-2 ml-12 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="break-words">{entry.error}</span>
        </div>
      )}
    </li>
  );
}

function LoadingState() {
  return (
    <div className="p-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading reminders…</span>
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 rounded-full" />
            <Skeleton className="h-9 w-9 rounded-lg" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-3 w-1/5" />
            </div>
            <Skeleton className="h-6 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="px-6 py-12 text-center" role="alert">
      <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
        Couldn't load reminders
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
