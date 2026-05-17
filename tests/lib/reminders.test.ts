import { describe, expect, it, vi } from 'vitest';

import {
  chunk,
  formatReminderTemplate,
  processReminders,
  REMINDER_TEMPLATE_NAME,
  type ExpiringMember,
  type LogEntry,
  type ProcessRemindersDeps,
} from '../../src/lib/reminders';
import type { MessagingResult, SentMessage } from '../../src/lib/messaging';

// ─── chunk ─────────────────────────────────────────────────────────────────

describe('chunk', () => {
  it('returns [] for empty input', () => {
    expect(chunk([], 10)).toEqual([]);
  });

  it('returns [] for non-positive size', () => {
    expect(chunk([1, 2, 3], 0)).toEqual([]);
    expect(chunk([1, 2, 3], -1)).toEqual([]);
  });

  it('returns [] for non-integer size', () => {
    expect(chunk([1, 2, 3], 1.5)).toEqual([]);
  });

  it('splits an exact multiple cleanly', () => {
    expect(chunk([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
  });

  it('keeps a partial trailing chunk', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('returns a single chunk when size >= length', () => {
    expect(chunk([1, 2, 3], 50)).toEqual([[1, 2, 3]]);
  });

  it('does not share array references with the input', () => {
    const src = [1, 2, 3];
    const out = chunk(src, 2);
    out[0].push(99);
    expect(src).toEqual([1, 2, 3]);
  });
});

// ─── formatReminderTemplate ────────────────────────────────────────────────

describe('formatReminderTemplate', () => {
  it('emits the campaign name plus name + DD/MM/YYYY date params', () => {
    const t = formatReminderTemplate({
      name: 'Asha Patel',
      current_expiry_date: '2026-05-22',
    });
    expect(t.name).toBe(REMINDER_TEMPLATE_NAME);
    expect(t.parameters).toEqual(['Asha Patel', '22/05/2026']);
  });

  it('passes through a malformed date instead of crashing', () => {
    const t = formatReminderTemplate({
      name: 'Asha',
      current_expiry_date: 'not-a-date',
    });
    expect(t.parameters).toEqual(['Asha', 'not-a-date']);
  });
});

// ─── processReminders ──────────────────────────────────────────────────────

type DepOverrides = Partial<ProcessRemindersDeps>;

function member(id: string, gymId = 'gym-1'): ExpiringMember {
  return {
    id,
    gym_id: gymId,
    name: `Member ${id}`,
    phone: `+9198765${id.padStart(5, '0')}`,
    current_expiry_date: '2026-05-22',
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

function makeDeps(overrides: DepOverrides = {}): {
  deps: ProcessRemindersDeps;
  recordLog: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  alreadySent: ReturnType<typeof vi.fn>;
  fetchExpiring: ReturnType<typeof vi.fn>;
} {
  const deps: ProcessRemindersDeps = {
    todayYMD: '2026-05-15',
    fetchExpiring: vi.fn(async () => [] as readonly ExpiringMember[]),
    alreadySent: vi.fn(async (_id: string, _today: string) => false),
    send: vi.fn(async (_m: ExpiringMember) => okResult('prov-1')),
    recordLog: vi.fn(async (_entry: LogEntry) => {}),
    ...overrides,
  };
  // Return the actual functions present on deps (post-override) so tests can
  // spy-assert on the same instance the orchestrator calls.
  return {
    deps,
    recordLog: deps.recordLog as ReturnType<typeof vi.fn>,
    send: deps.send as ReturnType<typeof vi.fn>,
    alreadySent: deps.alreadySent as ReturnType<typeof vi.fn>,
    fetchExpiring: deps.fetchExpiring as ReturnType<typeof vi.fn>,
  };
}

describe('processReminders — empty state', () => {
  it('returns zeroed summary when nothing is expiring', async () => {
    const { deps, send, recordLog } = makeDeps();
    const summary = await processReminders(deps);
    expect(summary).toEqual({
      total: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      errors: [],
      batchesProcessed: 0,
      yielded: false,
    });
    expect(send).not.toHaveBeenCalled();
    expect(recordLog).not.toHaveBeenCalled();
  });
});

describe('processReminders — happy path', () => {
  it('sends each member exactly once and records status=sent', async () => {
    const members = [member('1'), member('2'), member('3')];
    const { deps, send, recordLog } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      send: vi.fn(async (m: ExpiringMember) => okResult(`prov-${m.id}`)),
    });

    const summary = await processReminders(deps);

    expect(send).toHaveBeenCalledTimes(3);
    expect(recordLog).toHaveBeenCalledTimes(3);
    expect(summary.total).toBe(3);
    expect(summary.sent).toBe(3);
    expect(summary.skipped).toBe(0);
    expect(summary.failed).toBe(0);
    expect(summary.errors).toEqual([]);
    expect(summary.batchesProcessed).toBe(1);
    expect(summary.yielded).toBe(false);

    const entries = recordLog.mock.calls.map((c) => c[0]) as LogEntry[];
    expect(entries.map((e) => e.status)).toEqual(['sent', 'sent', 'sent']);
    expect(entries.map((e) => e.provider_message_id)).toEqual([
      'prov-1',
      'prov-2',
      'prov-3',
    ]);
    expect(entries.every((e) => e.type === 'reminder')).toBe(true);
    expect(entries.every((e) => e.sent_on === '2026-05-15')).toBe(true);
    expect(entries.every((e) => e.error === null)).toBe(true);
  });

  it('writes provider_message_id=null when adapter omits it', async () => {
    const { deps, recordLog } = makeDeps({
      fetchExpiring: vi.fn(async () => [member('1')]),
      send: vi.fn(async () => okResult(undefined)),
    });
    await processReminders(deps);
    const [entry] = recordLog.mock.calls[0] as [LogEntry];
    expect(entry.provider_message_id).toBeNull();
    expect(entry.status).toBe('sent');
  });
});

describe('processReminders — idempotency', () => {
  it('skips members whose alreadySent probe returns true', async () => {
    const members = [member('1'), member('2'), member('3')];
    const alreadySent = vi.fn(async (id: string) => id === '2');
    const { deps, send, recordLog } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      alreadySent,
    });

    const summary = await processReminders(deps);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ id: '2' }));
    expect(summary.sent).toBe(2);
    expect(summary.skipped).toBe(1);
    expect(summary.failed).toBe(0);

    const skippedEntry = (recordLog.mock.calls as Array<[LogEntry]>)
      .map(([e]) => e)
      .find((e) => e.member_id === '2');
    expect(skippedEntry).toMatchObject({
      status: 'skipped',
      error: null,
      provider_message_id: null,
      type: 'reminder',
    });
  });

  it('threads todayYMD into both the probe and the log row', async () => {
    const today = '2026-12-31';
    const { deps, alreadySent, recordLog } = makeDeps({
      todayYMD: today,
      fetchExpiring: vi.fn(async () => [member('1')]),
    });
    await processReminders(deps);
    expect(alreadySent).toHaveBeenCalledWith('1', today);
    const [entry] = recordLog.mock.calls[0] as [LogEntry];
    expect(entry.sent_on).toBe(today);
  });
});

describe('processReminders — failures', () => {
  it('records failed sends without crashing and surfaces error codes', async () => {
    const members = [member('1'), member('2')];
    const send = vi.fn(async (m: ExpiringMember) => {
      return m.id === '1' ? failResult('rate_limited', 'slow down') : okResult('prov-2');
    });
    const { deps, recordLog } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      send,
    });

    const summary = await processReminders(deps);

    expect(summary.sent).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.errors).toEqual([
      { memberId: '1', code: 'rate_limited', message: 'slow down' },
    ]);

    const entries = recordLog.mock.calls.map((c) => c[0]) as LogEntry[];
    const failed = entries.find((e) => e.member_id === '1');
    expect(failed).toMatchObject({
      status: 'failed',
      error: 'rate_limited: slow down',
      provider_message_id: null,
    });
  });

  it('continues the batch after one failure', async () => {
    const members = [member('1'), member('2'), member('3')];
    const send = vi.fn(async (m: ExpiringMember) =>
      m.id === '2' ? failResult('network') : okResult(`prov-${m.id}`),
    );
    const { deps } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      send,
    });

    const summary = await processReminders(deps);
    expect(send).toHaveBeenCalledTimes(3);
    expect(summary.sent).toBe(2);
    expect(summary.failed).toBe(1);
  });
});

describe('processReminders — batching', () => {
  it('chunks the work into batches of size N', async () => {
    const members = Array.from({ length: 120 }, (_, i) => member(String(i + 1)));
    const { deps } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      batchSize: 50,
    });
    const summary = await processReminders(deps);
    // 120 / 50 = 2 full batches + 1 partial of 20 = 3 batches.
    expect(summary.batchesProcessed).toBe(3);
    expect(summary.sent).toBe(120);
    expect(summary.yielded).toBe(false);
  });

  it('defaults batchSize to 50', async () => {
    const members = Array.from({ length: 51 }, (_, i) => member(String(i + 1)));
    const { deps } = makeDeps({ fetchExpiring: vi.fn(async () => members) });
    const summary = await processReminders(deps);
    // 51 / 50 → 2 batches (50 + 1).
    expect(summary.batchesProcessed).toBe(2);
  });

  it('yields after the configured batch count when shouldContinue returns false', async () => {
    const members = Array.from({ length: 150 }, (_, i) => member(String(i + 1)));
    const shouldContinue = vi.fn((done: number) => done < 2);
    const send = vi.fn(async (m: ExpiringMember) => okResult(`prov-${m.id}`));
    const { deps } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      send,
      batchSize: 50,
      shouldContinue,
    });

    const summary = await processReminders(deps);
    // shouldContinue allows the first 2 batches, refuses the 3rd. Processed = 100.
    expect(send).toHaveBeenCalledTimes(100);
    expect(summary.sent).toBe(100);
    expect(summary.batchesProcessed).toBe(2);
    expect(summary.yielded).toBe(true);
    // total reflects the full unprocessed set so the cron can see the gap.
    expect(summary.total).toBe(150);
  });

  it('does not call shouldContinue after the last batch', async () => {
    const members = Array.from({ length: 50 }, (_, i) => member(String(i + 1)));
    const shouldContinue = vi.fn(() => true);
    const { deps } = makeDeps({
      fetchExpiring: vi.fn(async () => members),
      batchSize: 50,
      shouldContinue,
    });
    const summary = await processReminders(deps);
    expect(summary.batchesProcessed).toBe(1);
    expect(summary.yielded).toBe(false);
    // Only one batch and it was the last -- no yield-decision needed.
    expect(shouldContinue).not.toHaveBeenCalled();
  });
});

describe('processReminders — tenant safety', () => {
  it('passes gym_id straight through to the log entry', async () => {
    const m1 = member('1', 'gym-A');
    const m2 = member('2', 'gym-B');
    const { deps, recordLog } = makeDeps({
      fetchExpiring: vi.fn(async () => [m1, m2]),
    });
    await processReminders(deps);
    const entries = recordLog.mock.calls.map((c) => c[0]) as LogEntry[];
    expect(entries.find((e) => e.member_id === '1')?.gym_id).toBe('gym-A');
    expect(entries.find((e) => e.member_id === '2')?.gym_id).toBe('gym-B');
  });
});
