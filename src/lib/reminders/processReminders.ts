// Pure orchestrator for the expiry-reminder cron. Owns:
//   1. Batching the expiring-set into chunks of N (default 50).
//   2. Per-row idempotency: skip when message_log already records a
//      status='sent' row for (member_id, type='reminder', sent_on=today).
//   3. Calling the injected sendMessage() once per non-deduped row.
//   4. Recording the outcome to message_log via the injected recordLog dep.
//   5. Optional wall-clock yield between chunks (edge function passes a
//      shouldContinue callback; CI/unit tests omit it).
//
// Pure in the sense that ALL side-effecting work (DB reads, sends, writes)
// is supplied by the caller as deps. That makes the file easy to unit-test
// in vitest -- no Supabase, no real fetch -- while the edge function entry
// passes real implementations. Same module ships to Deno unchanged.

import type { MessagingError, MessagingResult, SentMessage } from '../messaging/index.ts';
import { chunk } from './chunk.ts';

// Minimum member fields the cron actually uses. Keeping this narrow lets the
// edge function project just these columns out of Supabase rather than
// shipping every member row through the function (CLAUDE.md §9 perf).
export type ExpiringMember = {
  id: string;
  gym_id: string;
  name: string;
  phone: string;
  current_expiry_date: string;
};

export type LogEntry = {
  gym_id: string;
  member_id: string;
  type: 'reminder';
  status: 'sent' | 'failed' | 'skipped';
  error: string | null;
  provider_message_id: string | null;
  sent_on: string; // YYYY-MM-DD
};

export type ProcessRemindersDeps = {
  // Fetch every member whose membership expires in the next N days AND
  // whose status isn't 'paused'. The SQL predicate MUST match
  // isExpiringInDays() in src/utils/members.ts exactly (HANDOVER §6.2 #3).
  fetchExpiring: () => Promise<readonly ExpiringMember[]>;

  // Idempotency probe: has a status='sent' row already been written for
  // (member_id, type='reminder', sent_on=todayYMD)? The dedupe key is also
  // used in the inserted log row so probe + write stay aligned.
  alreadySent: (memberId: string, todayYMD: string) => Promise<boolean>;

  // Send a single reminder. Injected so unit tests can drive every outcome
  // (ok, rate_limited, network, ...) and the edge function passes a real
  // sendMessage bound to env. The orchestrator never imports the adapter
  // directly -- keeps it vendor-neutral per CLAUDE.md §8.
  send: (member: ExpiringMember) => Promise<MessagingResult<SentMessage>>;

  // Append an audit row. The dedupe probe consults the same store.
  recordLog: (entry: LogEntry) => Promise<void>;

  // "Today" in the gym's local timezone, YYYY-MM-DD. The edge function
  // computes this once at start; tests pass any string.
  todayYMD: string;

  // Defaults to 50 (CLAUDE.md §12 step 6).
  batchSize?: number;

  // Optional yield hook. Called after each completed batch with the count
  // of batches done; returning false stops processing so the caller can
  // bail out before hitting the 60s wall-clock. Defaults to "always
  // continue".
  shouldContinue?: (batchesDone: number) => boolean;
};

export type ReminderSummary = {
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  // Per-failure detail so the cron can surface a non-empty error list in
  // its response body without bloating successful runs.
  errors: Array<{ memberId: string; code: MessagingError['code']; message: string }>;
  batchesProcessed: number;
  yielded: boolean;
};

const DEFAULT_BATCH_SIZE = 50;

export async function processReminders(
  deps: ProcessRemindersDeps,
): Promise<ReminderSummary> {
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const shouldContinue = deps.shouldContinue ?? (() => true);

  const summary: ReminderSummary = {
    total: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    batchesProcessed: 0,
    yielded: false,
  };

  const members = await deps.fetchExpiring();
  summary.total = members.length;
  if (members.length === 0) return summary;

  const batches = chunk(members, batchSize);

  for (const batch of batches) {
    for (const member of batch) {
      await processOne(member, deps, summary);
    }
    summary.batchesProcessed += 1;

    // Yield after a completed batch so the partial work is durable in
    // message_log even if the cron exits early.
    if (summary.batchesProcessed < batches.length && !shouldContinue(summary.batchesProcessed)) {
      summary.yielded = true;
      break;
    }
  }

  return summary;
}

async function processOne(
  member: ExpiringMember,
  deps: ProcessRemindersDeps,
  summary: ReminderSummary,
): Promise<void> {
  // Idempotency probe first -- a previous run today already sent this.
  if (await deps.alreadySent(member.id, deps.todayYMD)) {
    summary.skipped += 1;
    await deps.recordLog({
      gym_id: member.gym_id,
      member_id: member.id,
      type: 'reminder',
      status: 'skipped',
      error: null,
      provider_message_id: null,
      sent_on: deps.todayYMD,
    });
    return;
  }

  // Template assembly lives inside the injected `send` (the edge function
  // wires it to formatReminderTemplate + the messaging adapter). The
  // orchestrator stays vendor-neutral -- per CLAUDE.md §8 the only thing it
  // knows about a reminder is the outcome code.
  const result = await deps.send(member);

  if (result.ok) {
    summary.sent += 1;
    await deps.recordLog({
      gym_id: member.gym_id,
      member_id: member.id,
      type: 'reminder',
      status: 'sent',
      error: null,
      provider_message_id: result.data.providerMessageId ?? null,
      sent_on: deps.todayYMD,
    });
    return;
  }

  summary.failed += 1;
  summary.errors.push({
    memberId: member.id,
    code: result.error.code,
    message: result.error.message,
  });
  await deps.recordLog({
    gym_id: member.gym_id,
    member_id: member.id,
    type: 'reminder',
    status: 'failed',
    error: `${result.error.code}: ${result.error.message}`,
    provider_message_id: null,
    sent_on: deps.todayYMD,
  });
}
