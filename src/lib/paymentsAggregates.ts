// Dashboard aggregates over the `payments` table.
//
// Returns three numbers + one breakdown the dashboard needs:
//   - monthlyRevenuePaise: SUM(amount_paise) for paid rows in the current
//     IST calendar month.
//   - pendingPaise: SUM(amount_paise) for all rows still in `pending`.
//   - methodBreakdown: COUNT by method of paid rows in a recent window
//     (default 30 days), normalized to percentages so the pie chart can
//     render labels directly (mirrors the original mock shape).
//
// Implementation: we fetch the rows once and aggregate client-side. The
// volume is tiny per gym (a few dozen paid rows per month at most), so a
// server-side SQL function or PostgREST `?select=sum(amount_paise)` doesn't
// pay off yet -- and the client-side path avoids a migration round-trip.
// If aggregate counts ever go four-digit, swap to a SQL function.
//
// Tenant scope: RLS on `payments` filters to the caller's gym automatically.
// We never pass gym_id from the client; PostgREST + RLS handle it.

import { supabase } from './supabase';
import type { PaymentMethodSlice } from '../utils/dashboard';

export type PaymentsAggregatesErrorCode = 'network' | 'forbidden' | 'unknown';

export type PaymentsAggregatesError = {
  code: PaymentsAggregatesErrorCode;
  message: string;
};

export type PaymentsAggregatesResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PaymentsAggregatesError };

export type DashboardAggregates = {
  monthlyRevenuePaise: number;
  pendingPaise: number;
  methodBreakdown: PaymentMethodSlice[];
};

type MinimalPaymentRow = {
  amount_paise: number;
  status: string;
  method: string | null;
  paid_on: string | null;
};

function err(
  code: PaymentsAggregatesErrorCode,
  message: string,
): PaymentsAggregatesError {
  return { code, message };
}

function mapPostgresError(
  code: string | undefined,
  message: string | undefined,
): PaymentsAggregatesError {
  const m = (message ?? '').toLowerCase();
  if (code === '42501' || m.includes('row-level security')) {
    return err('forbidden', "You can't read payments for this gym.");
  }
  return err('unknown', message ?? 'Could not load payment aggregates.');
}

// Inputs are YYYY-MM-DD strings (IST). DashboardPage passes `todayIN()` +
// derived month-start; tests pass any pair.
export type GetDashboardAggregatesInput = {
  monthStartYMD: string;
  todayYMD: string;
  breakdownLookbackDays?: number; // default 30
};

export async function getDashboardAggregates(
  input: GetDashboardAggregatesInput,
): Promise<PaymentsAggregatesResult<DashboardAggregates>> {
  try {
    // ONE query: paid OR pending. Filters keep the payload small even if a
    // gym has years of history. We don't need amount_paise for rows outside
    // (paid + this month) ∪ (pending), so the OR-filter is the tight slice.
    //
    // Postgrest OR syntax: `.or('status.eq.pending,and(status.eq.paid,paid_on.gte.X,paid_on.lte.Y)')`
    const lookbackDays = input.breakdownLookbackDays ?? 30;
    const breakdownStart = subtractDaysYMD(input.todayYMD, lookbackDays);
    // Widen paid_on lower bound to the lookback start (which is <= monthStart
    // by definition for the 30-day lookback), so a single query covers both
    // the monthly-revenue slice AND the breakdown lookback window.
    const paidLowerBound =
      breakdownStart < input.monthStartYMD ? breakdownStart : input.monthStartYMD;

    const { data, error } = await supabase
      .from('payments')
      .select('amount_paise, status, method, paid_on')
      .or(
        `status.eq.pending,and(status.eq.paid,paid_on.gte.${paidLowerBound},paid_on.lte.${input.todayYMD})`,
      );

    if (error) {
      return { ok: false, error: mapPostgresError(error.code, error.message) };
    }

    const rows = (data ?? []) as MinimalPaymentRow[];
    return {
      ok: true,
      data: deriveAggregates(rows, {
        monthStartYMD: input.monthStartYMD,
        todayYMD: input.todayYMD,
        breakdownStartYMD: breakdownStart,
      }),
    };
  } catch (e) {
    return {
      ok: false,
      error: err('network', e instanceof Error ? e.message : 'Network request failed.'),
    };
  }
}

// Exported for unit testing without supabase. DashboardPage doesn't call this
// directly -- it goes through getDashboardAggregates above.
export function deriveAggregates(
  rows: MinimalPaymentRow[],
  scope: {
    monthStartYMD: string;
    todayYMD: string;
    breakdownStartYMD: string;
  },
): DashboardAggregates {
  let monthlyRevenuePaise = 0;
  let pendingPaise = 0;
  const methodCounts = new Map<string, number>();
  let totalPaidInWindow = 0;

  for (const r of rows) {
    if (r.status === 'pending') {
      pendingPaise += r.amount_paise;
      continue;
    }
    if (r.status !== 'paid' || !r.paid_on) continue;

    if (r.paid_on >= scope.monthStartYMD && r.paid_on <= scope.todayYMD) {
      monthlyRevenuePaise += r.amount_paise;
    }
    if (r.paid_on >= scope.breakdownStartYMD && r.paid_on <= scope.todayYMD) {
      const methodKey = methodLabel(r.method);
      methodCounts.set(methodKey, (methodCounts.get(methodKey) ?? 0) + 1);
      totalPaidInWindow += 1;
    }
  }

  const methodBreakdown: PaymentMethodSlice[] = [];
  if (totalPaidInWindow > 0) {
    for (const [method, count] of methodCounts) {
      // Percentage to one decimal then rounded to int -- matches the pie
      // chart's label format. Rounding may leave a one-percent gap; that's
      // visually acceptable for a dashboard tile.
      methodBreakdown.push({
        method,
        value: Math.round((count / totalPaidInWindow) * 100),
      });
    }
    // Stable sort: descending by share so the pie's largest slice is at top.
    methodBreakdown.sort((a, b) => b.value - a.value);
  }

  return { monthlyRevenuePaise, pendingPaise, methodBreakdown };
}

// Capitalize the raw enum into a display label. NULL method (data oddity)
// shows as "Other" rather than getting dropped silently.
function methodLabel(raw: string | null): string {
  if (!raw) return 'Other';
  switch (raw) {
    case 'razorpay':
      return 'Razorpay';
    case 'cash':
      return 'Cash';
    case 'upi':
      return 'UPI';
    case 'other':
      return 'Other';
    default:
      return raw;
  }
}

// Inlined date math so this file stays portable. Mirrors addDaysYMD in
// webhooks/razorpay.ts but in the negative direction.
function subtractDaysYMD(ymd: string, days: number): string {
  const [yStr, mStr, dStr] = ymd.split('-');
  const t = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) - days);
  const out = new Date(t);
  const yy = out.getUTCFullYear();
  const mm = String(out.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(out.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// Returns the first-of-month YMD for the given IST today.
export function monthStartYMD(todayYMD: string): string {
  return `${todayYMD.slice(0, 7)}-01`;
}
