// Authenticated home. Wrapped by AppShell at the route layer, so this file
// renders only the page-specific content.

import { Activity, AlertCircle, Clock, IndianRupee, Users } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import OwnerPhoneBanner from '../components/dashboard/OwnerPhoneBanner';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageError from '../components/layout/PageError';
import PageHeader from '../components/layout/PageHeader';
import PageShell from '../components/layout/PageShell';
import StatCard from '../components/StatCard';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useHasPermission } from '../hooks/useHasPermission';
import { PERMISSIONS } from '../lib/permissions';
import { listMembers } from '../lib/members';
import {
  getDashboardAggregates,
  monthStartYMD,
  type DashboardAggregates,
} from '../lib/paymentsAggregates';
import { todayIN } from '../utils/date';
import { formatCurrency } from '../utils/formatters';
import {
  deriveKpis,
  monthlyMemberGrowth,
  type KpiCounts,
  type MonthBucket,
} from '../utils/dashboard';

// Recharts is ~110 KB gzipped. Lazy-loading the analytics section keeps it
// out of the main bundle so the dashboard's KPI tiles paint quickly, and
// other routes never pay the recharts cost. The chart code lives in
// src/components/dashboard/DashboardAnalytics.tsx.
const DashboardAnalytics = lazy(() => import('../components/dashboard/DashboardAnalytics'));

// Window for the "Expiring this week" tile. 7 inclusive of today => members
// expiring today through today+7 (8 calendar days). Kept here, not in the
// predicate, so the reminder cron (Step 6) can reuse the predicate with its
// own lead time without inheriting a dashboard-specific default.
const EXPIRING_SOON_DAYS = 7;

// KPIs + growth chart derive from listMembers(); revenue/pending/method pie
// derive from getDashboardAggregates(). Both fetches run in parallel; the
// page renders 'ready' only when BOTH land so the tiles can't disagree.
type DashboardState =
  | { kind: 'loading' }
  | {
      kind: 'ready';
      kpis: KpiCounts;
      growth: MonthBucket[];
      aggregates: DashboardAggregates;
    }
  | { kind: 'error'; message: string };

export default function DashboardPage() {
  const auth = useAuth();
  // Per CLAUDE.md §14.4: manager + staff never see aggregate revenue,
  // pending totals (also a money aggregate), or the payment-method pie.
  // The KPI strip + analytics section both check these keys so the page
  // degrades gracefully for non-owner roles without losing the universal
  // surfaces (active members, expiring-this-week, member growth).
  const canSeeRevenue = useHasPermission(PERMISSIONS.DashboardViewRevenue);
  const canSeePaymentMix = useHasPermission(PERMISSIONS.DashboardViewPaymentMix);
  const [state, setState] = useState<DashboardState>({ kind: 'loading' });
  const currencyCode = auth.status === 'authenticated' ? auth.gym.currency ?? 'INR' : 'INR';

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const today = todayIN();
    const [membersResult, aggregatesResult] = await Promise.all([
      listMembers(),
      getDashboardAggregates({
        monthStartYMD: monthStartYMD(today),
        todayYMD: today,
      }),
    ]);
    if (!membersResult.ok) {
      setState({ kind: 'error', message: membersResult.error.message });
      return;
    }
    if (!aggregatesResult.ok) {
      setState({ kind: 'error', message: aggregatesResult.error.message });
      return;
    }
    const kpis = deriveKpis(membersResult.data, today, EXPIRING_SOON_DAYS);
    const growth = monthlyMemberGrowth(membersResult.data, today);
    setState({
      kind: 'ready',
      kpis,
      growth,
      aggregates: aggregatesResult.data,
    });
  }, []);

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    void load();
  }, [auth.status, load]);

  if (auth.status !== 'authenticated') return null;

  const firstName = auth.profile.full_name.split(' ')[0];

  const formatCount = (pick: (s: Extract<DashboardState, { kind: 'ready' }>) => number): string => {
    if (state.kind === 'ready') return String(pick(state));
    if (state.kind === 'loading') return '…';
    return '—';
  };

  // Paise → whole units → formatted currency. State-aware: '…' while loading,
  // '—' on error, real value when ready.
  const formatPaise = (pick: (s: Extract<DashboardState, { kind: 'ready' }>) => number): string => {
    if (state.kind === 'loading') return '…';
    if (state.kind === 'error') return '—';
    return formatCurrency(Math.round(pick(state) / 100), currencyCode);
  };

  const activeValue = formatCount((s) => s.kpis.activeCount);
  const expiringValue = formatCount((s) => s.kpis.expiringCount);
  const monthlyRevenueValue = formatPaise((s) => s.aggregates.monthlyRevenuePaise);
  const pendingValue = formatPaise((s) => s.aggregates.pendingPaise);

  // Pass-through props for the lazy analytics section. 'ready' carries both
  // growth (line chart) and methodBreakdown (pie chart) so the child stays
  // dumb -- no fetching, no derivation -- just rendering.
  const analyticsProps =
    state.kind === 'ready'
      ? ({
          state: 'ready',
          growth: state.growth,
          methodBreakdown: state.aggregates.methodBreakdown,
        } as const)
      : state.kind === 'loading'
        ? ({ state: 'loading' } as const)
        : ({ state: 'error' } as const);

  const header = (
    <PageHeader
      title={`Welcome back, ${firstName}`}
      description={`Here's how ${auth.gym.name} is doing.`}
    />
  );

  return (
    <PageShell header={header}>
      <OwnerPhoneBanner gym={auth.gym} />
      {state.kind === 'error' ? (
        <Card className="mb-8">
          <PageError
            title="Couldn't load dashboard"
            message={state.message}
            onRetry={() => void load()}
          />
        </Card>
      ) : (
        <>
          <section
            className={
              canSeeRevenue
                ? 'mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4'
                : 'mb-8 grid gap-4 sm:grid-cols-2'
            }
            aria-label="At a glance"
          >
            <StatCard label="Active members" value={activeValue} icon={Users} tone="primary" />
            <StatCard label="Expiring this week" value={expiringValue} icon={Clock} tone="warning" />
            {canSeeRevenue && (
              <>
                <StatCard label="Monthly revenue" value={monthlyRevenueValue} icon={IndianRupee} tone="success" />
                <StatCard label="Pending payments" value={pendingValue} icon={AlertCircle} tone="danger" />
              </>
            )}
          </section>

          <Suspense fallback={<AnalyticsFallback showPaymentMix={canSeePaymentMix} />}>
            <DashboardAnalytics {...analyticsProps} showPaymentMix={canSeePaymentMix} />
          </Suspense>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
          <CardDescription>
            Member changes, payments, and reminder logs will appear here.
          </CardDescription>
        </CardHeader>
        <CardContent className="pb-8">
          <PageEmptyState
            icon={Activity}
            title="No activity yet"
            description="Once you add your first member, you'll see updates here."
            action={
              <Button asChild>
                <Link to="/members">Go to members</Link>
              </Button>
            }
          />
        </CardContent>
      </Card>
    </PageShell>
  );
}

// Skeleton-shaped fallback that matches the analytics row footprint so the
// dashboard doesn't visibly reflow when the lazy chunk arrives. Mirrors the
// payment-mix gating so non-owners see a single full-width placeholder
// rather than an empty second column flashing during the lazy import.
function AnalyticsFallback({ showPaymentMix }: { showPaymentMix: boolean }) {
  return (
    <section
      className={showPaymentMix ? 'mb-8 grid gap-4 lg:grid-cols-3' : 'mb-8'}
      aria-label="Analytics loading"
    >
      <div
        className={
          (showPaymentMix ? 'lg:col-span-2 ' : '') +
          'h-80 rounded-xl border border-stone-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900'
        }
        aria-hidden="true"
      />
      {showPaymentMix && (
        <div
          className="h-80 rounded-xl border border-stone-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
          aria-hidden="true"
        />
      )}
    </section>
  );
}
