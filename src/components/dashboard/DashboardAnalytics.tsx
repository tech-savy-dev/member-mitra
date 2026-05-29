// Lazy chart section. Split out of DashboardPage so recharts (~112 KB
// gzipped after tree-shaking, comfortably blowing the 200 KB main-bundle
// budget in CLAUDE.md §9) is code-split into its own chunk that only loads
// when the user actually reaches /dashboard. The KPI tiles + page shell
// stay in the main chunk so first paint isn't blocked.
//
// Export is `default` so DashboardPage can `React.lazy(() => import(...))`.

import { TrendingUp, Wallet } from 'lucide-react';
import {
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../ThemeProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui';
import {
  type MonthBucket,
  type PaymentMethodSlice,
} from '../../utils/dashboard';

// Brand-aligned palette for the payment method pie. Indigo (primary) +
// amber (accent) + emerald (success) -- all already in DESIGN.md §2.
const PIE_COLORS = ['#4f46e5', '#f59e0b', '#10b981', '#a3a3a3'];

type Props = (
  | { state: 'loading' }
  | { state: 'error' }
  | {
      state: 'ready';
      growth: MonthBucket[];
      // 9.4: pie data flows in as a prop (real aggregates off the `payments`
      // table). Empty array means "no paid rows in the lookback window" --
      // the pie card renders a "no data yet" placeholder instead of a chart.
      methodBreakdown: PaymentMethodSlice[];
    }
) & {
  // RBAC §14.4 gate: payment-method pie is owner-only. When false, the
  // analytics row collapses to a single column (member growth full-width)
  // so manager / staff don't see a vacant slot.
  showPaymentMix?: boolean;
};

export default function DashboardAnalytics(props: Props) {
  const showPaymentMix = props.showPaymentMix ?? true;
  const theme = useTheme();
  const isDark = theme.resolved === 'dark';
  const axisColor = isDark ? '#a3a3a3' : '#525252';
  const gridColor = isDark ? '#262626' : '#e7e5e4';

  // Pie data is real now (step 9.4). Pulled from `methodBreakdown` prop.
  const pieData: PaymentMethodSlice[] =
    props.state === 'ready' ? props.methodBreakdown : [];

  return (
    <section
      className={
        showPaymentMix ? 'mb-8 grid gap-4 lg:grid-cols-3' : 'mb-8'
      }
      aria-label="Analytics"
    >
      <Card className={showPaymentMix ? 'lg:col-span-2' : undefined}>
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:ring-indigo-900">
              <TrendingUp className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <CardTitle>Member growth</CardTitle>
              <CardDescription>Cumulative members over the last 6 months.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pb-6">
          <div
            className="h-64 w-full text-neutral-600 dark:text-neutral-400"
            role="img"
            aria-label="Member growth chart"
          >
            {props.state === 'ready' ? (
              // Pass a concrete height (matching the h-64 wrapper = 256 px)
              // so recharts' first synchronous render has a positive
              // dimension. Otherwise it warns about width(-1)/height(-1)
              // until its internal ResizeObserver fires after first paint.
              <ResponsiveContainer width="100%" height={256}>
                <LineChart
                  data={props.growth}
                  margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                >
                  <defs>
                    <linearGradient id="memberGrowthStroke" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#818cf8" />
                      <stop offset="100%" stopColor="#4338ca" />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="month"
                    stroke={axisColor}
                    tick={{ fill: axisColor, fontSize: 12 }}
                    tickLine={false}
                    axisLine={{ stroke: gridColor }}
                  />
                  <YAxis
                    stroke={axisColor}
                    tick={{ fill: axisColor, fontSize: 12 }}
                    tickLine={false}
                    axisLine={{ stroke: gridColor }}
                    allowDecimals={false}
                    width={32}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#171717' : '#ffffff',
                      border: `1px solid ${gridColor}`,
                      borderRadius: 8,
                      fontSize: 13,
                    }}
                    labelStyle={{ color: isDark ? '#fafafa' : '#0a0a0a', fontWeight: 600 }}
                    cursor={{ stroke: gridColor, strokeWidth: 1 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="total"
                    stroke="url(#memberGrowthStroke)"
                    strokeWidth={3}
                    dot={{ r: 4, fill: '#4338ca', strokeWidth: 0 }}
                    activeDot={{ r: 6, fill: '#4338ca', strokeWidth: 2, stroke: '#ffffff' }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <ChartPlaceholder state={props.state} />
            )}
          </div>
        </CardContent>
      </Card>

      {showPaymentMix && (
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600 ring-1 ring-amber-100 dark:bg-amber-950 dark:text-amber-400 dark:ring-amber-900">
              <Wallet className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <CardTitle>Payment methods</CardTitle>
              <CardDescription>Share of paid payments over the last 30 days.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pb-6">
          <div
            className="h-64 w-full"
            role="img"
            aria-label="Payment methods chart"
          >
            {props.state === 'ready' && pieData.length > 0 ? (
              <ResponsiveContainer width="100%" height={256}>
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="method"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={2}
                    stroke={isDark ? '#171717' : '#ffffff'}
                    strokeWidth={2}
                    isAnimationActive={false}
                  >
                    {pieData.map((slice, i) => (
                      <Cell key={slice.method} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#171717' : '#ffffff',
                      border: `1px solid ${gridColor}`,
                      borderRadius: 8,
                      fontSize: 13,
                    }}
                    labelStyle={{ color: isDark ? '#fafafa' : '#0a0a0a', fontWeight: 600 }}
                    formatter={(value, name) => [`${String(value)}%`, String(name)]}
                  />
                  <Legend
                    verticalAlign="bottom"
                    iconType="circle"
                    wrapperStyle={{ fontSize: 12, color: axisColor }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <PieEmptyOrLoading state={props.state} />
            )}
          </div>
        </CardContent>
      </Card>
      )}
    </section>
  );
}

function PieEmptyOrLoading({ state }: { state: 'loading' | 'error' | 'ready' }) {
  const message =
    state === 'loading'
      ? 'Loading chart…'
      : state === 'error'
        ? 'Could not load chart data.'
        : 'No payments in the last 30 days.';
  return (
    <div className="flex h-full w-full items-center justify-center text-sm text-neutral-500 dark:text-neutral-400">
      {message}
    </div>
  );
}

function ChartPlaceholder({ state }: { state: 'loading' | 'error' }) {
  return (
    <div className="flex h-full w-full items-center justify-center text-sm text-neutral-500 dark:text-neutral-400">
      {state === 'loading' ? 'Loading chart…' : 'Could not load chart data.'}
    </div>
  );
}
