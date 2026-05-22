import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same chainable Supabase mock pattern as tests/lib/paymentsList.test.ts.
const sb = vi.hoisted(() => {
  type ChainResult = { data?: unknown; error?: unknown };
  const builder: Record<string, unknown> = {};

  const setResolved = (value: ChainResult) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.resolve(value).then(onFulfilled, onRejected);
  };
  const setRejected = (error: unknown) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.reject(error).then(onFulfilled, onRejected);
  };

  const reset = () => {
    builder.select = vi.fn().mockReturnValue(builder);
    builder.order = vi.fn().mockReturnValue(builder);
    builder.limit = vi.fn().mockReturnValue(builder);
    setResolved({ data: null, error: null });
  };

  reset();
  const from = vi.fn().mockReturnValue(builder);
  return { from, builder, reset, setResolved, setRejected };
});

vi.mock('../../src/lib/supabase', () => ({ supabase: { from: sb.from } }));

import { listMessageLog } from '../../src/lib/messageLogList';

const logRow = {
  id: 'log-1',
  gym_id: 'gym-1',
  member_id: 'mem-1',
  type: 'membership_expiry_reminder',
  status: 'sent',
  sent_at: '2026-05-15T09:00:00Z',
  sent_on: '2026-05-15',
  provider_message_id: 'wa-1',
  error: null,
  created_at: '2026-05-15T09:00:00Z',
  members: { name: 'Asha Patel' },
};

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

describe('listMessageLog', () => {
  it('returns rows joined with member name, ordered by sent_at desc, limited to 200', async () => {
    sb.setResolved({ data: [logRow], error: null });
    const result = await listMessageLog();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toHaveLength(1);
      expect(result.data[0].members?.name).toBe('Asha Patel');
    }
    expect(sb.from).toHaveBeenCalledWith('message_log');
    expect(sb.builder.order).toHaveBeenCalledWith('sent_at', { ascending: false });
    expect(sb.builder.limit).toHaveBeenCalledWith(200);
  });

  it('requests the members relationship select', async () => {
    sb.setResolved({ data: [], error: null });
    await listMessageLog();
    const selectArg = (sb.builder.select as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(selectArg).toMatch(/members:member_id\s*\(\s*name\s*\)/);
  });

  it('returns empty array when no rows', async () => {
    sb.setResolved({ data: [], error: null });
    const result = await listMessageLog();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('returns empty array when data is null', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await listMessageLog();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('maps RLS denial to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const result = await listMessageLog();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await listMessageLog();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('surfaces failed-send entries with error text', async () => {
    sb.setResolved({
      data: [{ ...logRow, status: 'failed', error: 'AiSensy 500: rate limited' }],
      error: null,
    });
    const result = await listMessageLog();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data[0].status).toBe('failed');
      expect(result.data[0].error).toBe('AiSensy 500: rate limited');
    }
  });
});
