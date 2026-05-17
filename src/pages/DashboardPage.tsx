// Authenticated home. Wrapped by AppShell at the route layer, so this file
// renders only the page-specific content.

import { Activity, AlertCircle, Clock, IndianRupee, Users } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageEmptyState from '../components/layout/PageEmptyState';
import PageHeader from '../components/layout/PageHeader';
import StatCard from '../components/StatCard';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { listMembers } from '../lib/members';
import { todayIN } from '../utils/date';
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

// Both KPIs and the growth chart derive from a single listMembers() fetch so
// the tiles + chart can't disagree against a stale snapshot.
type DashboardState =
  | { kind: 'loading' }
  | { kind: 'ready'; kpis: KpiCounts; growth: MonthBucket[] }
  | { kind: 'error' };

export default function DashboardPage() {
  const auth = useAuth();
  const [state, setState] = useState<DashboardState>({ kind: 'loading' });

  useEffect(() => {
    if (auth.status !== 'authenticated') return;
    let cancelled = false;
    void (async () => {
      const result = await listMembers();
      if (cancelled) return;
      if (result.ok) {
        const today = todayIN();
        const kpis = deriveKpis(result.data, today, EXPIRING_SOON_DAYS);
        const growth = monthlyMemberGrowth(result.data, today);
        setState({ kind: 'ready', kpis, growth });
      } else {
        setState({ kind: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.status]);

  if (auth.status !== 'authenticated') return null;

  const firstName = auth.profile.full_name.split(' ')[0];

  const formatKpi = (pick: (s: Extract<DashboardState, { kind: 'ready' }>) => number): string => {
    if (state.kind === 'ready') return String(pick(state));
    if (state.kind === 'loading') return '…';
    return '—';
  };

  const activeValue = formatKpi((s) => s.kpis.activeCount);
  const expiringValue = formatKpi((s) => s.kpis.expiringCount);

  // Pass-through props for the lazy analytics section. Keeping the shape
  // discriminated by `state` mirrors the local DashboardState union so the
  // child can stay dumb -- no fetching, no derivation -- just rendering.
  const analyticsProps =
    state.kind === 'ready'
      ? ({ state: 'ready', growth: state.growth } as const)
      : state.kind === 'loading'
        ? ({ state: 'loading' } as const)
        : ({ state: 'error' } as const);

  return (
    <>
      <PageHeader
        title={`Welcome back, ${firstName}`}
        description={`Here's how ${auth.gym.name} is doing.`}
      />

      <section
        className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="At a glance"
      >
        <StatCard label="Active members" value={activeValue} icon={Users} tone="primary" />
        <StatCard label="Expiring this week" value={expiringValue} icon={Clock} tone="warning" />
        <StatCard label="Monthly revenue" value="₹0" icon={IndianRupee} tone="success" />
        <StatCard label="Pending payments" value="₹0" icon={AlertCircle} tone="danger" />
      </section>

      <Suspense fallback={<AnalyticsFallback />}>
        <DashboardAnalytics {...analyticsProps} />
      </Suspense>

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
    </>
  );
}

// Skeleton-shaped fallback that matches the analytics row footprint so the
// dashboard doesn't visibly reflow when the lazy chunk arrives.
function AnalyticsFallback() {
  return (
    <section
      className="mb-8 grid gap-4 lg:grid-cols-3"
      aria-label="Analytics loading"
    >
      <div
        className="lg:col-span-2 h-80 rounded-xl border border-stone-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
        aria-hidden="true"
      />
      <div
        className="h-80 rounded-xl border border-stone-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
        aria-hidden="true"
      />
    </section>
  );
}
