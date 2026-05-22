// Pure orchestrator for the owner's-daily-summary cron (Step 10).
//
// One call to `computeGymSummary(deps, gymId, asOfDate)` returns the
// aggregates the AiSensy template will render to the gym owner that night:
//   * Members joined today
//   * Payments collected today (count, total paise, split by method)
//   * Members expiring in the next 7 days (inclusive of asOfDate through +7)
//
// Pure in the sense `processReminders` is pure: all side effects (DB reads)
// are supplied by the caller as deps. That makes every branch unit-testable
// in vitest with vi.fn() stubs and keeps the same module portable to the
// Deno edge entrypoint built in 10.1.c. The orchestrator never imports
// Supabase or the messaging adapter -- per CLAUDE.md §8 only the edge
// function knows the providers exist.
//
// Why three separate deps instead of one `fetchSummaryData`:
//   The three aggregates hit three different tables on three different
//   predicates (members.joined_on, payments.paid_on, members.current_expiry_date).
//   No single PostgREST query covers all three, so the edge function will
//   parallelize via Promise.all and pass each resolver in. Per-aggregate
//   stubs also keep the test matrix flat -- one fake per branch.
//
// Decisions worth noting (locked with the user before 10.1.a):
//   * Send time: 21:00 IST end-of-day. asOfDate is the gym-local IST day the
//     summary is reporting on (typically "today" at 21:00 IST cron-fire).
//   * Template shape: 6 numeric params built from this output by template.ts
//     (10.1.b). This file only owns the shape, not the rendering.
//   * Zero-activity gyms are skipped at the send layer. This file exposes the
//     `hasActivity` flag so the edge function can short-circuit BEFORE
//     calling the messaging adapter.

// Method taxonomy mirrors the schema CHECK on payments.method (migration
// 0009). Null is treated as 'other' so the rendered breakdown sums to the
// total even when historical / hand-inserted rows lack a method.
export type PaymentMethod = 'razorpay' | 'cash' | 'upi' | 'other';

// Narrow projection of `payments` the orchestrator actually consumes.
// Keeping it narrow lets the edge function project just these columns and
// avoids shipping every cell through the cron (CLAUDE.md §9 perf).
export type PaidPaymentRow = {
  amount_paise: number;
  method: PaymentMethod | null;
};

export type ComputeGymSummaryDeps = {
  // Count of `members` rows for this gym with `joined_on = asOfDate` (IST).
  // Paused members count too -- the owner cares about *signups*, not active
  // status on signup day.
  countMembersJoinedOn: (gymId: string, dateYMD: string) => Promise<number>;

  // All `payments` rows with `status='paid' AND paid_on = asOfDate` for the
  // gym, projected to the two columns we aggregate.
  fetchPaidPaymentsOn: (gymId: string, dateYMD: string) => Promise<readonly PaidPaymentRow[]>;

  // Count of members whose `current_expiry_date` falls in the inclusive
  // window [asOfDate, asOfDate+7] AND status != 'paused'. Mirrors the
  // semantics of `isExpiringInDays(member, 7, asOfDate)` from
  // src/utils/members.ts so the daily summary and the reminder cron agree
  // on who counts as "expiring soon".
  countExpiringInWindow: (gymId: string, fromYMD: string, throughYMD: string) => Promise<number>;
};

export type MethodBreakdown = {
  razorpay: number; // paise
  cash: number;     // paise
  upi: number;      // paise
  other: number;    // paise
};

export type GymSummary = {
  gymId: string;
  asOfDate: string; // YYYY-MM-DD (IST)
  membersJoinedToday: number;
  paidToday: {
    count: number;
    totalPaise: number;
    byMethod: MethodBreakdown;
  };
  expiringNext7Days: number;
  // True when ANY of the three signals is non-zero. The send-daily-summary
  // edge function consults this to skip zero-activity gyms (per the locked
  // decision); the orchestrator itself stays decision-free.
  hasActivity: boolean;
};

const EXPIRY_WINDOW_DAYS = 7;

export async function computeGymSummary(
  deps: ComputeGymSummaryDeps,
  gymId: string,
  asOfDate: string,
): Promise<GymSummary> {
  const throughYMD = addDaysYMD(asOfDate, EXPIRY_WINDOW_DAYS);

  // Parallel fan-out -- the three aggregates have no ordering dependency.
  // Promise.all surfaces the first rejection so an upstream Supabase outage
  // fails the gym fast instead of partially reporting.
  const [membersJoinedToday, paidRows, expiringNext7Days] = await Promise.all([
    deps.countMembersJoinedOn(gymId, asOfDate),
    deps.fetchPaidPaymentsOn(gymId, asOfDate),
    deps.countExpiringInWindow(gymId, asOfDate, throughYMD),
  ]);

  const paidToday = aggregatePaid(paidRows);

  const hasActivity =
    membersJoinedToday > 0 || paidToday.count > 0 || expiringNext7Days > 0;

  return {
    gymId,
    asOfDate,
    membersJoinedToday,
    paidToday,
    expiringNext7Days,
    hasActivity,
  };
}

// Exported so 10.1.b's template builder can re-use the same accumulator
// shape without round-tripping through computeGymSummary in unit tests.
export function aggregatePaid(rows: readonly PaidPaymentRow[]): {
  count: number;
  totalPaise: number;
  byMethod: MethodBreakdown;
} {
  const byMethod: MethodBreakdown = { razorpay: 0, cash: 0, upi: 0, other: 0 };
  let totalPaise = 0;

  for (const row of rows) {
    const bucket: PaymentMethod = row.method ?? 'other';
    byMethod[bucket] += row.amount_paise;
    totalPaise += row.amount_paise;
  }

  return { count: rows.length, totalPaise, byMethod };
}

// Inclusive YYYY-MM-DD addition. Duplicated from webhooks/razorpay.ts so
// the dailySummary module is independent and Deno-portable; tests pin the
// math directly.
export function addDaysYMD(ymd: string, days: number): string {
  const [yStr, mStr, dStr] = ymd.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const t = Date.UTC(y, m - 1, d + days);
  const out = new Date(t);
  const yy = out.getUTCFullYear();
  const mm = String(out.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(out.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// Re-export the multi-gym driver and its types so callers (tests, the edge
// function) get the entire dailySummary surface area from one import path.
// The cyclic edge (processDailySummary.ts -> ./index.ts for computeGymSummary
// + types) is safe because the only runtime reference inside
// processDailySummary.ts is inside a function body, not at module-load time
// -- by the time processDailySummary() is called, computeGymSummary is
// already defined in this file.
export {
  processDailySummary,
  type DailySummaryFailure,
  type DailySummaryLogEntry,
  type DailySummaryReport,
  type DailySummarySkipReason,
  type ProcessDailySummaryDeps,
} from './processDailySummary.ts';

// Resolver helper consumed by the 10.1.c.iii edge function. Surfaced here so
// the same import path covers the whole dailySummary surface (orchestrator
// + driver + template + resolver). See ./resolveOwnerRecipient.ts for the
// placeholder rationale.
export {
  PLACEHOLDER_OWNER_PHONE,
  ownerRecipientFromGym,
  type GymOwnerRow,
} from './resolveOwnerRecipient.ts';

// Template re-exports keep the edge function importing one path. The
// orchestrator stays template-agnostic (it never references either symbol).
export {
  OWNER_DAILY_SUMMARY_TEMPLATE_NAME,
  buildOwnerDailySummaryParams,
  formatOwnerDailySummaryTemplate,
} from './template.ts';
