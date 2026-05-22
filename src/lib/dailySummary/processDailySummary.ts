// Pure multi-gym driver for the owner's-daily-summary cron (Step 10.1.c).
// Walks every gym, computes its daily summary via computeGymSummary, and
// fires the WhatsApp message via the injected `send` dep.
//
// Pure in the sense `processReminders` is pure: ALL side effects (gym list,
// owner-phone lookup, dedupe probe, send, audit log) are supplied by the
// caller. Same module ships to the Deno edge entrypoint unchanged.
//
// Decisions locked with the user at 10.1.c entry:
//   * Per-gym failure isolation: one gym throwing or returning a send error
//     MUST NOT stop the run. Failures aggregate into report.failed[] and the
//     edge function returns a single JSON response. Mirrors processReminders.
//   * Zero-activity gyms (membersJoined=0, paid=0, expiring=0) are skipped
//     via summary.hasActivity so the owner doesn't get a "₹0 / ₹0" report.
//   * Owner phone missing -> status='skipped', error='no_recipient'. Treated
//     as ops config, not a send failure: it's recoverable without retries.
//   * Idempotency: hasAlreadySentToday(gymId, asOfDate) probes a sent row in
//     message_log keyed on (gym_id, type='daily_summary', sent_on). Re-firing
//     the cron the same day is a no-op (the partial index added in 10.1.c.ii
//     makes the probe O(log n)).
//   * Template assembly lives INSIDE the `send` dep, not in this module. The
//     orchestrator stays template-agnostic -- the edge function calls
//     formatOwnerDailySummaryTemplate() before sendMessage(). Same adapter
//     boundary as processReminders.
//
// What this module DOES NOT import (intentional, per CLAUDE.md §8 +
// Deno-portability):
//   * No Supabase client (the edge function injects DB-shaped deps).
//   * No messaging adapter (only the `Recipient` / `MessagingResult` types).
//   * No formatOwnerDailySummaryTemplate (lives behind the `send` dep).
//   * No cross-Deno-portable-module imports (chunk is duplicated locally;
//     processReminders' chunk.ts is in a sibling module and not re-imported).

import type {
  MessagingError,
  MessagingResult,
  Recipient,
  SentMessage,
} from '../messaging/index.ts';
import {
  computeGymSummary,
  type ComputeGymSummaryDeps,
  type GymSummary,
} from './index.ts';

// Mirrors the message_log columns the daily-summary cron writes. member_id
// is dropped from this row shape -- it is nullable on the table once
// 10.1.c.ii lands. `type` is locked to the literal 'daily_summary' so a
// dep wired to the wrong cron can't pollute the reminder dedupe key.
export type DailySummaryLogEntry = {
  gym_id: string;
  type: 'daily_summary';
  status: 'sent' | 'failed' | 'skipped';
  error: string | null;
  provider_message_id: string | null;
  sent_on: string; // YYYY-MM-DD (asOfDate)
};

// The three reasons a gym is skipped. Stored in message_log.error so the
// admin "recent messages" UI can render them; surfaced separately in the
// run report so ops dashboards can distinguish "config" (no_recipient)
// from "no work to do" (no_activity) from "re-fire" (already_sent).
export type DailySummarySkipReason =
  | 'already_sent'
  | 'no_activity'
  | 'no_recipient';

export type DailySummaryFailure = {
  gymId: string;
  // 'unhandled' is the bucket for synchronous throws (e.g. supabase rejected
  // the summary query). Distinct from MessagingError.code which only covers
  // adapter-level outcomes.
  code: MessagingError['code'] | 'unhandled';
  message: string;
};

export type DailySummaryReport = {
  totalGyms: number;
  sent: number;
  skippedAlreadySent: number;
  skippedNoActivity: number;
  skippedNoRecipient: number;
  failed: DailySummaryFailure[];
  batchesProcessed: number;
};

export type ProcessDailySummaryDeps = {
  // Every gym we should consider for this run. Service-role bypasses RLS
  // so the edge function lists all gyms in one query.
  listGymIds: () => Promise<readonly string[]>;

  // Per-gym idempotency probe. True when a status='sent' message_log row
  // exists for (gym_id, type='daily_summary', sent_on=asOfDate).
  hasAlreadySentToday: (gymId: string, asOfDate: string) => Promise<boolean>;

  // The WhatsApp recipient for the owner of `gymId`, or null when no phone
  // is configured. Null is a skip ('no_recipient'), not a failure -- the
  // cron should re-attempt once the owner sets a phone via the UI.
  resolveOwnerRecipient: (gymId: string) => Promise<Recipient | null>;

  // Plumbed into the inner computeGymSummary call. The edge function wires
  // the three resolvers to Supabase service-role queries.
  summaryDeps: ComputeGymSummaryDeps;

  // Send the rendered template to the resolved owner. The dep owns template
  // assembly (calls formatOwnerDailySummaryTemplate internally) so the
  // orchestrator stays template-agnostic.
  send: (to: Recipient, summary: GymSummary) => Promise<MessagingResult<SentMessage>>;

  // Append an audit row to message_log. Called for every outcome (sent,
  // failed, skipped). If recordLog itself throws, the orchestrator catches
  // and continues -- the in-memory report still reflects the outcome.
  recordLog: (entry: DailySummaryLogEntry) => Promise<void>;

  // Gym-local "today" (IST for v1) the run is reporting on. The edge
  // function computes this once at start; tests pass any string.
  asOfDate: string;

  // Defaults to 50. Each batch fans out across gyms in parallel via
  // Promise.all -- gyms are independent of one another so the run-report
  // aggregation is order-insensitive.
  batchSize?: number;
};

const DEFAULT_BATCH_SIZE = 50;

export async function processDailySummary(
  deps: ProcessDailySummaryDeps,
): Promise<DailySummaryReport> {
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  const report: DailySummaryReport = {
    totalGyms: 0,
    sent: 0,
    skippedAlreadySent: 0,
    skippedNoActivity: 0,
    skippedNoRecipient: 0,
    failed: [],
    batchesProcessed: 0,
  };

  const gymIds = await deps.listGymIds();
  report.totalGyms = gymIds.length;
  if (gymIds.length === 0) return report;

  for (const batch of chunk(gymIds, batchSize)) {
    await Promise.all(batch.map((gymId) => processOne(gymId, deps, report)));
    report.batchesProcessed += 1;
  }

  return report;
}

async function processOne(
  gymId: string,
  deps: ProcessDailySummaryDeps,
  report: DailySummaryReport,
): Promise<void> {
  try {
    if (await deps.hasAlreadySentToday(gymId, deps.asOfDate)) {
      report.skippedAlreadySent += 1;
      await safeLog(deps, makeSkipEntry(gymId, deps.asOfDate, 'already_sent'));
      return;
    }

    const summary = await computeGymSummary(
      deps.summaryDeps,
      gymId,
      deps.asOfDate,
    );
    if (!summary.hasActivity) {
      report.skippedNoActivity += 1;
      await safeLog(deps, makeSkipEntry(gymId, deps.asOfDate, 'no_activity'));
      return;
    }

    const recipient = await deps.resolveOwnerRecipient(gymId);
    if (!recipient) {
      report.skippedNoRecipient += 1;
      await safeLog(deps, makeSkipEntry(gymId, deps.asOfDate, 'no_recipient'));
      return;
    }

    const result = await deps.send(recipient, summary);
    if (result.ok) {
      report.sent += 1;
      await safeLog(deps, {
        gym_id: gymId,
        type: 'daily_summary',
        status: 'sent',
        error: null,
        provider_message_id: result.data.providerMessageId ?? null,
        sent_on: deps.asOfDate,
      });
      return;
    }

    report.failed.push({
      gymId,
      code: result.error.code,
      message: result.error.message,
    });
    await safeLog(deps, {
      gym_id: gymId,
      type: 'daily_summary',
      status: 'failed',
      error: `${result.error.code}: ${result.error.message}`,
      provider_message_id: null,
      sent_on: deps.asOfDate,
    });
  } catch (e) {
    // Per-gym error isolation. A thrown error from any dep (listGymIds is
    // outside this try, but summaryDeps / resolveOwnerRecipient / send can
    // all throw) lands here. The run continues with the next gym.
    const message = e instanceof Error ? e.message : String(e);
    report.failed.push({ gymId, code: 'unhandled', message });
    await safeLog(deps, {
      gym_id: gymId,
      type: 'daily_summary',
      status: 'failed',
      error: `unhandled: ${message}`,
      provider_message_id: null,
      sent_on: deps.asOfDate,
    });
  }
}

function makeSkipEntry(
  gymId: string,
  sentOn: string,
  reason: DailySummarySkipReason,
): DailySummaryLogEntry {
  return {
    gym_id: gymId,
    type: 'daily_summary',
    status: 'skipped',
    error: reason,
    provider_message_id: null,
    sent_on: sentOn,
  };
}

// recordLog itself throwing must not propagate -- the in-memory report has
// already captured the outcome and a downstream Supabase outage shouldn't
// abort the remaining gyms in the batch. Missing log rows surface as a
// gap in the message_log dashboard, not as a crashed cron.
async function safeLog(
  deps: ProcessDailySummaryDeps,
  entry: DailySummaryLogEntry,
): Promise<void> {
  try {
    await deps.recordLog(entry);
  } catch {
    // Intentionally swallowed. See above.
  }
}

// Local chunker. Duplicates src/lib/reminders/chunk.ts behaviour to keep
// the dailySummary module self-contained -- per the handover rule, no
// cross-Deno-portable-module runtime imports. Empty input or non-positive
// size returns [].
function chunk<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size <= 0) return [];
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
