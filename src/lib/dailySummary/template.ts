// AiSensy template parameter builder for the Owner's Daily Summary cron
// (Step 10.1.b). Pure function consuming the `GymSummary` aggregate produced
// by `computeGymSummary` in ./index.ts.
//
// Param order is locked with the user (6 numeric AiSensy params, decided
// before 10.1.a) and rendered in this exact sequence:
//
//   {{1}}  membersJoinedToday           e.g. "2"
//   {{2}}  paidToday.count              e.g. "5"
//   {{3}}  paidToday.totalPaise         e.g. "₹12,500"     (all methods)
//   {{4}}  paidToday.byMethod.cash      e.g. "₹3,000"
//   {{5}}  razorpay + upi               e.g. "₹9,500"      (cash-vs-online split)
//   {{6}}  expiringNext7Days            e.g. "3"
//
// Decisions locked with the user at the start of 10.1.b:
//   * {{5}} "online" = razorpay + upi only. `'other'` (which mops up null-method
//     historical rows in aggregatePaid) deliberately does NOT roll into the
//     online line -- it would falsely label legacy rows as digital collection.
//     If 'other' ever matters operationally, we add {{7}} later; for V1 it
//     stays out of the WhatsApp report. Note that this means
//     {{3}} (totalPaise) may exceed {{4}} + {{5}} when 'other' > 0 -- that's
//     intentional, the totals line is the authoritative "what was collected".
//   * Zero amounts render as "₹0" (not "—") so every currency line is a
//     parseable amount and the operator scans a consistent column.
//   * Locale is en-IN (lakh / crore grouping) per CLAUDE.md §8 Indian-first
//     defaults -- matches src/utils/formatters.ts:formatCurrency() everywhere
//     else in the app.
//
// Why this file duplicates the INR renderer instead of importing
// formatCurrency from src/utils/formatters.ts:
//   Same reasoning as src/lib/reminders/template.ts. The Deno edge function
//   in 10.1.c bundles this module directly; importing from src/utils drags
//   the rest of the formatter / phone-formatting tree into the edge bundle
//   for no gain. `Intl.NumberFormat` itself ships in both V8 (Deno) and the
//   browser, so the minimal renderer is portable as-is. Both copies use
//   identical options (`en-IN`, `currency: INR`, fraction digits 0) so the
//   rendering stays in lockstep -- if formatters.ts ever changes the digit
//   grouping, the daily-summary tests fail loudly and we update both.

import type { GymSummary } from './index.ts';
import type { MessageTemplate } from '../messaging/index.ts';

// AiSensy campaign name. Must already be approved in the AiSensy dashboard
// with 6 ordered body parameters in the order above. The cron MUST NOT
// interpolate raw body text (CLAUDE.md §7 + AiSensy rejects unapproved bodies).
export const OWNER_DAILY_SUMMARY_TEMPLATE_NAME = 'owner_daily_summary';

// Builds the 6 positional AiSensy params from a GymSummary. Pure -- no
// side effects, no clock reads, no Supabase. Same module ships unchanged
// to the Deno edge entrypoint in 10.1.c.
export function buildOwnerDailySummaryParams(summary: GymSummary): string[] {
  const cashPaise = summary.paidToday.byMethod.cash;
  const onlinePaise =
    summary.paidToday.byMethod.razorpay + summary.paidToday.byMethod.upi;

  return [
    String(summary.membersJoinedToday),
    String(summary.paidToday.count),
    formatPaiseINR(summary.paidToday.totalPaise),
    formatPaiseINR(cashPaise),
    formatPaiseINR(onlinePaise),
    String(summary.expiringNext7Days),
  ];
}

// Convenience wrapper that returns the full vendor-neutral MessageTemplate
// (name + parameters) so the edge function in 10.1.c can pass the result
// straight to sendMessage() without re-naming the campaign locally.
// Mirrors formatReminderTemplate() in src/lib/reminders/template.ts.
export function formatOwnerDailySummaryTemplate(
  summary: GymSummary,
): MessageTemplate {
  return {
    name: OWNER_DAILY_SUMMARY_TEMPLATE_NAME,
    parameters: buildOwnerDailySummaryParams(summary),
  };
}

// ─── INR rendering (paise → "₹X,XX,XXX") ──────────────────────────────────
//
// Deno-portable: relies only on Intl.NumberFormat (ECMA-402, available in
// both V8 and the browser). Module-scope cache so we build the formatter
// once per process even when the cron iterates over hundreds of gyms.
const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  // Plans store paise but we display rupees. Trim fraction digits so the
  // template line reads "₹1,500" not "₹1,500.00" -- consistent with the
  // dashboard's formatCurrency().
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

// Paise → display rupees. Math.round() collapses any sub-rupee residue
// (which shouldn't exist in practice -- plan prices and Razorpay amounts
// are whole rupees * 100 -- but a hand-inserted historical row with odd
// paise would otherwise render as "₹1,500.50" and confuse the operator).
function formatPaiseINR(paise: number): string {
  const rupees = Math.round(paise / 100);
  return INR_FORMATTER.format(rupees);
}
