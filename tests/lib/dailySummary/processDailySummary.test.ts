import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  processDailySummary,
  type ComputeGymSummaryDeps,
  type DailySummaryLogEntry,
  type PaidPaymentRow,
  type ProcessDailySummaryDeps,
} from '../../../src/lib/dailySummary';
import type {
  MessagingResult,
  Recipient,
  SentMessage,
} from '../../../src/lib/messaging';

// ─── Fixtures ───────────────────────────────────────────────────────────────

const AS_OF = '2026-05-19';

function recipient(suffix: string): Recipient {
  // E.164. The tests don't validate the format itself -- that's the resolver
  // dep's job. Just need a stable shape for assertions.
  return { phone: `+91999990000${suffix}`, name: `Owner ${suffix}` };
}

function emptySummaryDeps(): ComputeGymSummaryDeps {
  return {
    countMembersJoinedOn: vi.fn(async () => 0),
    fetchPaidPaymentsOn: vi.fn(async () => [] as PaidPaymentRow[]),
    countExpiringInWindow: vi.fn(async () => 0),
  };
}

function activeSummaryDeps(): ComputeGymSummaryDeps {
  // Non-zero on at least one signal so summary.hasActivity === true.
  return {
    countMembersJoinedOn: vi.fn(async () => 2),
    fetchPaidPaymentsOn: vi.fn(async () => [
      { amount_paise: 150_000, method: 'cash' },
      { amount_paise: 200_000, method: 'razorpay' },
    ] as PaidPaymentRow[]),
    countExpiringInWindow: vi.fn(async () => 1),
  };
}

function okResult(providerMessageId?: string): MessagingResult<SentMessage> {
  return { ok: true, data: { providerMessageId } };
}

function failResult(
  code: 'rate_limited' | 'auth_failed' | 'network' | 'provider_error',
  message = 'boom',
): MessagingResult<SentMessage> {
  return { ok: false, error: { code, message } };
}

type DepOverrides = Partial<ProcessDailySummaryDeps>;

function makeDeps(overrides: DepOverrides = {}): {
  deps: ProcessDailySummaryDeps;
  send: ReturnType<typeof vi.fn>;
  recordLog: ReturnType<typeof vi.fn>;
  listGymIds: ReturnType<typeof vi.fn>;
  hasAlreadySentToday: ReturnType<typeof vi.fn>;
  resolveOwnerRecipient: ReturnType<typeof vi.fn>;
} {
  const deps: ProcessDailySummaryDeps = {
    asOfDate: AS_OF,
    listGymIds: vi.fn(async () => [] as readonly string[]),
    hasAlreadySentToday: vi.fn(async () => false),
    resolveOwnerRecipient: vi.fn(async (gymId: string) =>
      recipient(gymId.replace('gym-', '')),
    ),
    summaryDeps: activeSummaryDeps(),
    send: vi.fn(async () => okResult('prov-1')),
    recordLog: vi.fn(async () => {}),
    ...overrides,
  };
  return {
    deps,
    send: deps.send as ReturnType<typeof vi.fn>,
    recordLog: deps.recordLog as ReturnType<typeof vi.fn>,
    listGymIds: deps.listGymIds as ReturnType<typeof vi.fn>,
    hasAlreadySentToday: deps.hasAlreadySentToday as ReturnType<typeof vi.fn>,
    resolveOwnerRecipient: deps.resolveOwnerRecipient as ReturnType<typeof vi.fn>,
  };
}

function entriesByGym(recordLog: ReturnType<typeof vi.fn>): Map<string, DailySummaryLogEntry> {
  const out = new Map<string, DailySummaryLogEntry>();
  for (const call of recordLog.mock.calls) {
    const entry = call[0] as DailySummaryLogEntry;
    out.set(entry.gym_id, entry);
  }
  return out;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─── Empty state ────────────────────────────────────────────────────────────

describe('processDailySummary — empty state', () => {
  it('returns a zeroed report when no gyms exist', async () => {
    const { deps, send, recordLog, hasAlreadySentToday } = makeDeps();
    const report = await processDailySummary(deps);
    expect(report).toEqual({
      totalGyms: 0,
      sent: 0,
      skippedAlreadySent: 0,
      skippedNoActivity: 0,
      skippedNoRecipient: 0,
      failed: [],
      batchesProcessed: 0,
    });
    expect(send).not.toHaveBeenCalled();
    expect(recordLog).not.toHaveBeenCalled();
    // No gyms -> no idempotency probes either.
    expect(hasAlreadySentToday).not.toHaveBeenCalled();
  });
});

// ─── Happy path ─────────────────────────────────────────────────────────────

describe('processDailySummary — happy path', () => {
  it('sends to each gym owner exactly once and logs status=sent', async () => {
    const gyms = ['gym-1', 'gym-2', 'gym-3'];
    const { deps, send, recordLog } = makeDeps({
      listGymIds: vi.fn(async () => gyms),
      send: vi.fn(async (to: Recipient) => okResult(`prov-${to.name.slice(-1)}`)),
    });

    const report = await processDailySummary(deps);

    expect(report.totalGyms).toBe(3);
    expect(report.sent).toBe(3);
    expect(report.skippedAlreadySent).toBe(0);
    expect(report.skippedNoActivity).toBe(0);
    expect(report.skippedNoRecipient).toBe(0);
    expect(report.failed).toEqual([]);
    expect(report.batchesProcessed).toBe(1);
    expect(send).toHaveBeenCalledTimes(3);

    const entries = entriesByGym(recordLog);
    expect(entries.size).toBe(3);
    for (const gymId of gyms) {
      const e = entries.get(gymId);
      expect(e).toMatchObject({
        gym_id: gymId,
        type: 'daily_summary',
        status: 'sent',
        error: null,
        sent_on: AS_OF,
      });
      expect(e!.provider_message_id).toMatch(/^prov-\d$/);
    }
  });

  it('records provider_message_id=null when the adapter omits it', async () => {
    const { deps, recordLog } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1']),
      send: vi.fn(async () => okResult(undefined)),
    });
    await processDailySummary(deps);
    const entry = recordLog.mock.calls[0][0] as DailySummaryLogEntry;
    expect(entry.provider_message_id).toBeNull();
    expect(entry.status).toBe('sent');
  });

  it('threads the gymId into computeGymSummary deps and resolveOwnerRecipient', async () => {
    const summaryDeps = activeSummaryDeps();
    const resolve = vi.fn(async (gymId: string) =>
      recipient(gymId.replace('gym-', '')),
    );
    const { deps } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-A', 'gym-B']),
      summaryDeps,
      resolveOwnerRecipient: resolve,
    });

    await processDailySummary(deps);

    expect(summaryDeps.countMembersJoinedOn).toHaveBeenCalledWith('gym-A', AS_OF);
    expect(summaryDeps.countMembersJoinedOn).toHaveBeenCalledWith('gym-B', AS_OF);
    expect(resolve).toHaveBeenCalledWith('gym-A');
    expect(resolve).toHaveBeenCalledWith('gym-B');
  });
});

// ─── Idempotency ────────────────────────────────────────────────────────────

describe('processDailySummary — idempotency', () => {
  it('skips gyms whose hasAlreadySentToday probe returns true', async () => {
    const gyms = ['gym-1', 'gym-2', 'gym-3'];
    const alreadySent = vi.fn(async (id: string) => id === 'gym-2');
    const { deps, send, recordLog } = makeDeps({
      listGymIds: vi.fn(async () => gyms),
      hasAlreadySentToday: alreadySent,
    });

    const report = await processDailySummary(deps);

    expect(report.sent).toBe(2);
    expect(report.skippedAlreadySent).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);

    const entries = entriesByGym(recordLog);
    expect(entries.get('gym-2')).toMatchObject({
      status: 'skipped',
      error: 'already_sent',
      provider_message_id: null,
    });
  });

  it('passes asOfDate to the dedupe probe and the log entries', async () => {
    const probe = vi.fn(async () => false);
    const { deps, recordLog } = makeDeps({
      asOfDate: '2027-01-15',
      listGymIds: vi.fn(async () => ['gym-1']),
      hasAlreadySentToday: probe,
    });

    await processDailySummary(deps);

    expect(probe).toHaveBeenCalledWith('gym-1', '2027-01-15');
    const entry = recordLog.mock.calls[0][0] as DailySummaryLogEntry;
    expect(entry.sent_on).toBe('2027-01-15');
  });

  it('does not call computeGymSummary or send when already sent today', async () => {
    const summaryDeps = activeSummaryDeps();
    const { deps, send } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1']),
      hasAlreadySentToday: vi.fn(async () => true),
      summaryDeps,
    });

    await processDailySummary(deps);

    expect(summaryDeps.countMembersJoinedOn).not.toHaveBeenCalled();
    expect(summaryDeps.fetchPaidPaymentsOn).not.toHaveBeenCalled();
    expect(summaryDeps.countExpiringInWindow).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

// ─── Zero-activity skip ─────────────────────────────────────────────────────

describe('processDailySummary — zero-activity skip', () => {
  it('skips a gym whose summary has no activity', async () => {
    const { deps, send, recordLog, resolveOwnerRecipient } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1']),
      summaryDeps: emptySummaryDeps(),
    });

    const report = await processDailySummary(deps);

    expect(report.sent).toBe(0);
    expect(report.skippedNoActivity).toBe(1);
    expect(send).not.toHaveBeenCalled();
    // Resolver should NOT be hit -- we short-circuit before bothering with
    // owner-phone lookups when there's nothing to report.
    expect(resolveOwnerRecipient).not.toHaveBeenCalled();

    const entry = recordLog.mock.calls[0][0] as DailySummaryLogEntry;
    expect(entry).toMatchObject({
      status: 'skipped',
      error: 'no_activity',
      provider_message_id: null,
    });
  });

  it('treats one zero-activity gym independently in a mixed batch', async () => {
    // gym-1 has activity, gym-2 doesn't, gym-3 has activity.
    const summary = vi.fn(async (gymId: string) => {
      // countMembersJoinedOn returns 0 for gym-2, 2 for others
      return gymId === 'gym-2' ? 0 : 2;
    });
    const { deps, send } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1', 'gym-2', 'gym-3']),
      summaryDeps: {
        countMembersJoinedOn: summary,
        fetchPaidPaymentsOn: vi.fn(async () => []),
        countExpiringInWindow: vi.fn(async () => 0),
      },
    });

    const report = await processDailySummary(deps);

    expect(report.sent).toBe(2);
    expect(report.skippedNoActivity).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

// ─── No-recipient skip ──────────────────────────────────────────────────────

describe('processDailySummary — no-recipient skip', () => {
  it('skips when resolveOwnerRecipient returns null', async () => {
    const { deps, send, recordLog } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1']),
      resolveOwnerRecipient: vi.fn(async () => null),
    });

    const report = await processDailySummary(deps);

    expect(report.sent).toBe(0);
    expect(report.skippedNoRecipient).toBe(1);
    expect(report.failed).toEqual([]);
    expect(send).not.toHaveBeenCalled();

    const entry = recordLog.mock.calls[0][0] as DailySummaryLogEntry;
    expect(entry).toMatchObject({
      status: 'skipped',
      error: 'no_recipient',
      provider_message_id: null,
    });
  });
});

// ─── Failures ───────────────────────────────────────────────────────────────

describe('processDailySummary — failures', () => {
  it('records failed sends without crashing and surfaces error codes', async () => {
    const send = vi.fn(async (to: Recipient) => {
      return to.name === 'Owner 1' ? failResult('rate_limited', 'slow down') : okResult('prov-2');
    });
    const { deps, recordLog } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1', 'gym-2']),
      send,
    });

    const report = await processDailySummary(deps);

    expect(report.sent).toBe(1);
    expect(report.failed).toEqual([
      { gymId: 'gym-1', code: 'rate_limited', message: 'slow down' },
    ]);

    const entries = entriesByGym(recordLog);
    expect(entries.get('gym-1')).toMatchObject({
      status: 'failed',
      error: 'rate_limited: slow down',
      provider_message_id: null,
    });
  });

  it('isolates per-gym throws so the rest of the run continues', async () => {
    const summaryDeps: ComputeGymSummaryDeps = {
      // gym-2 throws inside computeGymSummary (one of the resolvers rejects).
      countMembersJoinedOn: vi.fn(async (gymId: string) => {
        if (gymId === 'gym-2') throw new Error('supabase down');
        return 2;
      }),
      fetchPaidPaymentsOn: vi.fn(async () => []),
      countExpiringInWindow: vi.fn(async () => 0),
    };
    const { deps, send } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1', 'gym-2', 'gym-3']),
      summaryDeps,
    });

    const report = await processDailySummary(deps);

    expect(report.sent).toBe(2);
    expect(report.failed).toEqual([
      { gymId: 'gym-2', code: 'unhandled', message: 'supabase down' },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('continues the run when recordLog itself throws', async () => {
    let logCalls = 0;
    const recordLog = vi.fn(async () => {
      logCalls += 1;
      if (logCalls === 1) throw new Error('insert failed');
    });
    const { deps } = makeDeps({
      listGymIds: vi.fn(async () => ['gym-1', 'gym-2']),
      recordLog,
    });

    const report = await processDailySummary(deps);

    // Both gyms still reported as sent in-memory even though gym-1's audit
    // row write failed. recordLog called twice (once per gym).
    expect(report.sent).toBe(2);
    expect(recordLog).toHaveBeenCalledTimes(2);
  });
});

// ─── Batching ───────────────────────────────────────────────────────────────

describe('processDailySummary — batching', () => {
  it('processes 120 gyms in 3 batches of 50 by default', async () => {
    const gyms = Array.from({ length: 120 }, (_, i) => `gym-${i + 1}`);
    const { deps } = makeDeps({
      listGymIds: vi.fn(async () => gyms),
    });

    const report = await processDailySummary(deps);

    expect(report.totalGyms).toBe(120);
    expect(report.sent).toBe(120);
    // 120 / 50 -> 2 full batches + 1 partial of 20.
    expect(report.batchesProcessed).toBe(3);
  });

  it('respects a custom batchSize', async () => {
    const gyms = Array.from({ length: 25 }, (_, i) => `gym-${i + 1}`);
    const { deps } = makeDeps({
      listGymIds: vi.fn(async () => gyms),
      batchSize: 10,
    });

    const report = await processDailySummary(deps);
    expect(report.batchesProcessed).toBe(3); // 10 + 10 + 5
    expect(report.sent).toBe(25);
  });
});

// ─── Tenant safety ──────────────────────────────────────────────────────────

describe('processDailySummary — tenant safety', () => {
  it('writes gym_id into every log entry verbatim', async () => {
    const gyms = ['gym-A', 'gym-B'];
    const { deps, recordLog } = makeDeps({
      listGymIds: vi.fn(async () => gyms),
    });

    await processDailySummary(deps);

    const entries = entriesByGym(recordLog);
    expect(entries.get('gym-A')?.gym_id).toBe('gym-A');
    expect(entries.get('gym-B')?.gym_id).toBe('gym-B');
  });
});
