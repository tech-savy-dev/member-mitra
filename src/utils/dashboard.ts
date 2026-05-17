// Dashboard derivations. Pure functions that take the same listMembers()
// snapshot the KPI tiles consume and turn it into chart-ready data. Lives in
// utils/ (not the page) so unit tests can exercise the math without rendering
// Recharts, and so the reminder cron / future server-side aggregation can
// reuse the same shape if we ever move this to the DB.
//
// Everything here takes `todayYMD` as a parameter -- same rule as
// isExpiringInDays. Callers in React pass `todayIN()`; tests pass any YMD.

import type { Member } from '../types/models';
import { computeMemberStatus, isExpiringInDays } from './members';

// ---- KPI tiles ------------------------------------------------------------

export type KpiCounts = {
  activeCount: number;
  expiringCount: number;
};

// Single pass over members so the two tiles can't disagree against a stale
// snapshot. Mirrors what DashboardPage used to do inline before 5.1b.
export function deriveKpis(
  members: Member[],
  todayYMD: string,
  expiringWindowDays: number,
): KpiCounts {
  let activeCount = 0;
  let expiringCount = 0;
  for (const m of members) {
    if (computeMemberStatus(m) === 'active') activeCount += 1;
    if (isExpiringInDays(m, expiringWindowDays, todayYMD)) expiringCount += 1;
  }
  return { activeCount, expiringCount };
}

// ---- Member growth (line chart) ------------------------------------------

export type MonthBucket = {
  // 3-letter month label, e.g. 'May'. Recharts uses this as the x-axis tick.
  month: string;
  // ISO key 'YYYY-MM' for stable sorting / tests / future tooltips.
  key: string;
  // Cumulative total of members whose joined_on is <= the LAST day of this
  // month. So a flat line means no joins in that month; a rising line means
  // new joins (members never "un-join" -- deletes shrink the table but the
  // growth chart is computed off the current snapshot, not history).
  total: number;
};

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

// Last 6 months ending in todayYMD's month, oldest -> newest. Cumulative
// member count derived from members[].joined_on. Members with NULL or
// malformed joined_on are ignored (defensive -- joined_on has a NOT NULL +
// default in the schema, but the snapshot is the authority).
export function monthlyMemberGrowth(
  members: Pick<Member, 'joined_on'>[],
  todayYMD: string,
): MonthBucket[] {
  const today = parseYMD(todayYMD);
  if (!today) return [];

  // Build 6 buckets ending in (today.year, today.month) inclusive.
  const buckets: { year: number; month: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    let month = today.month - i;
    let year = today.year;
    while (month <= 0) {
      month += 12;
      year -= 1;
    }
    buckets.push({ year, month });
  }

  // Pre-parse joined dates once.
  const joined: { year: number; month: number }[] = [];
  for (const m of members) {
    const parsed = parseYMD(m.joined_on);
    if (parsed) joined.push(parsed);
  }

  return buckets.map(({ year, month }) => {
    let total = 0;
    for (const j of joined) {
      if (j.year < year || (j.year === year && j.month <= month)) total += 1;
    }
    const key = `${year}-${String(month).padStart(2, '0')}`;
    return { month: MONTH_NAMES[month - 1], key, total };
  });
}

// ---- Payment method (pie chart) ------------------------------------------

export type PaymentMethodSlice = {
  method: string;
  // Share as a whole number 0-100 (recharts uses raw values, but keeping the
  // sum at 100 means slice labels can show percentages directly).
  value: number;
};

// TODO(step-7): replace with real aggregation off the `payments` table once
// Razorpay + cash payment recording lands. Returning a stable placeholder
// here keeps the dashboard layout finished even before any payment data
// exists -- the alternative is an empty card on every fresh gym for weeks.
export function paymentMethodBreakdown(): PaymentMethodSlice[] {
  return [
    { method: 'UPI', value: 62 },
    { method: 'Cash', value: 23 },
    { method: 'Card', value: 15 },
  ];
}

// ---- helpers --------------------------------------------------------------

function parseYMD(value: string | null | undefined): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}
