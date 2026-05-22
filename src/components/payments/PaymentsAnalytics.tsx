// Lazy analytics section for /payments. Carries everything that touches
// Recharts -- the hero "today's collection" card and the sparkline KPI tiles.
//
// Why a separate file: Recharts is ~110 KB gzipped. If we import it from the
// main page module, it lands in the eager bundle and blows the 200 KB main-
// bundle budget (CLAUDE.md §9). Same pattern as DashboardAnalytics.tsx.
// PaymentsPage code-splits this via React.lazy(() => import(...)) and
// renders a minimal fallback while the chunk loads.

import {
  CheckCircle2,
  Clock,
  IndianRupee,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer } from 'recharts';
import { Card, CardContent } from '../ui';
import { cn } from '../../lib/cn';
import { formatCurrency } from '../../utils/formatters';

export type DailyPoint = { day: string; paise: number };

export type PaymentsAnalyticsProps = {
  todayPaise: number;
  yesterdayPaise: number;
  heroSeries: DailyPoint[];
  collectedPaise: number;
  pendingPaise: number;
  paidCount: number;
  collectedSeries: DailyPoint[];
  pendingSeries: DailyPoint[];
  paidCountSeries: DailyPoint[];
  currencyCode: string;
};

type SparkTone = 'success' | 'warning' | 'primary' | 'danger';

const SPARK_STROKE: Record<SparkTone, string> = {
  success: '#10b981',
  warning: '#f59e0b',
  primary: '#4f46e5',
  danger: '#f43f5e',
};

const TONE_TILE: Record<SparkTone, string> = {
  primary:
    'bg-indigo-50 text-indigo-600 ring-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:ring-indigo-900',
  success:
    'bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-950 dark:text-emerald-400 dark:ring-emerald-900',
  warning:
    'bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950 dark:text-amber-400 dark:ring-amber-900',
  danger:
    'bg-rose-50 text-rose-600 ring-rose-100 dark:bg-rose-950 dark:text-rose-400 dark:ring-rose-900',
};

function paiseToWhole(paise: number): number {
  return Math.round(paise / 100);
}

function Sparkline({ data, tone }: { data: DailyPoint[]; tone: SparkTone }) {
  const stroke = SPARK_STROKE[tone];
  const gradientId = `spark-${tone}`;
  const allZero = data.every((d) => d.paise === 0);
  return (
    <div className="h-10 w-full" aria-hidden="true">
      <ResponsiveContainer width="100%" height={40}>
        <AreaChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.35} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="paise"
            stroke={stroke}
            strokeWidth={allZero ? 1 : 2}
            strokeOpacity={allZero ? 0.4 : 1}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

type KpiTileProps = {
  label: string;
  value: string;
  icon: LucideIcon;
  tone: SparkTone;
  series: DailyPoint[];
};

function KpiTile({ label, value, icon: Icon, tone, series }: KpiTileProps) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'inline-flex h-9 w-9 items-center justify-center rounded-lg ring-1',
              TONE_TILE[tone],
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              {label}
            </p>
            <p className="mt-1 text-2xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
              {value}
            </p>
          </div>
        </div>
        <div className="mt-3">
          <Sparkline data={series} tone={tone} />
        </div>
      </CardContent>
    </Card>
  );
}

// Hero variant of the KPI tile -- sized identically to the KPI tiles in the
// row, but adopts the brand gradient + delta line + bigger amount so it
// stays visually distinct as the page's primary metric.
function HeroTile({
  todayPaise,
  yesterdayPaise,
  series,
  currencyCode,
}: {
  todayPaise: number;
  yesterdayPaise: number;
  series: DailyPoint[];
  currencyCode: string;
}) {
  const delta = todayPaise - yesterdayPaise;
  const deltaTone: 'up' | 'down' | 'neutral' =
    delta > 0 ? 'up' : delta < 0 ? 'down' : 'neutral';
  const DeltaIcon = delta < 0 ? TrendingDown : TrendingUp;
  const deltaPretty =
    delta === 0
      ? 'Same as yesterday'
      : `${delta > 0 ? '+' : '−'}${formatCurrency(paiseToWhole(Math.abs(delta)), currencyCode)} vs yesterday`;
  const deltaClass =
    deltaTone === 'up'
      ? 'text-emerald-700 dark:text-emerald-400'
      : deltaTone === 'down'
        ? 'text-rose-700 dark:text-rose-400'
        : 'text-neutral-500 dark:text-neutral-400';

  return (
    <Card className="relative overflow-hidden border-indigo-100 dark:border-indigo-900/40">
      {/* Logo-echo gradient halo in the corner. Restricted per DESIGN.md §12
          "no full-page gradients" -- this is a 48 px wash, decorative only. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-gradient-to-br from-indigo-400/30 to-amber-300/30 blur-3xl"
      />
      <CardContent className="relative p-5">
        <div className="flex items-start gap-3">
          <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-sm">
            <IndianRupee className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-indigo-700 dark:text-indigo-400">
              Today's collection
            </p>
            <p className="mt-1 truncate text-2xl font-bold tracking-tight text-neutral-950 dark:text-neutral-50">
              {formatCurrency(paiseToWhole(todayPaise), currencyCode)}
            </p>
            <p className={cn('mt-0.5 inline-flex items-center gap-1 text-xs font-medium', deltaClass)}>
              <DeltaIcon className="h-3 w-3" aria-hidden="true" />
              {deltaPretty}
            </p>
          </div>
        </div>
        <div className="mt-3">
          <Sparkline data={series} tone="primary" />
        </div>
      </CardContent>
    </Card>
  );
}

export default function PaymentsAnalytics(props: PaymentsAnalyticsProps) {
  // One row across the full width on lg+. Mobile stacks 1-col, sm/md uses
  // 2-col so the hero gets the leftmost slot.
  return (
    <section
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      aria-label="Payments at a glance"
    >
      <HeroTile
        todayPaise={props.todayPaise}
        yesterdayPaise={props.yesterdayPaise}
        series={props.heroSeries}
        currencyCode={props.currencyCode}
      />
      <KpiTile
        label="Collected this month"
        value={formatCurrency(paiseToWhole(props.collectedPaise), props.currencyCode)}
        icon={IndianRupee}
        tone="success"
        series={props.collectedSeries}
      />
      <KpiTile
        label="Pending"
        value={formatCurrency(paiseToWhole(props.pendingPaise), props.currencyCode)}
        icon={Clock}
        tone="warning"
        series={props.pendingSeries}
      />
      <KpiTile
        label="Paid this month"
        value={String(props.paidCount)}
        icon={CheckCircle2}
        tone="primary"
        series={props.paidCountSeries}
      />
    </section>
  );
}
