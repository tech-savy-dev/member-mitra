import { beforeEach, describe, expect, it, vi } from 'vitest';

// Chainable Supabase query-builder mock. markGymOnboarded uses two distinct
// chain terminals:
//   * UPDATE path:  .update().eq().is().select()  -- awaited directly (no
//     .single()). We drive it via builder.then so the chain is thenable.
//   * READ fallback: .select().eq().single() -- driven via builder.single.
// Each test sets one or both terminals depending on which paths it exercises.
const sb = vi.hoisted(() => {
  type ChainResult = { data?: unknown; error?: unknown };

  const builder: Record<string, unknown> = {};

  const setUpdateResolved = (value: ChainResult) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.resolve(value).then(onFulfilled, onRejected);
  };
  const setUpdateRejected = (error: unknown) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.reject(error).then(onFulfilled, onRejected);
  };
  const setReadResolved = (value: ChainResult) => {
    (builder as { single: ReturnType<typeof vi.fn> }).single = vi
      .fn()
      .mockResolvedValue(value);
  };
  const setReadRejected = (error: unknown) => {
    (builder as { single: ReturnType<typeof vi.fn> }).single = vi
      .fn()
      .mockRejectedValue(error);
  };

  const reset = () => {
    builder.select = vi.fn().mockReturnValue(builder);
    builder.update = vi.fn().mockReturnValue(builder);
    builder.eq = vi.fn().mockReturnValue(builder);
    builder.is = vi.fn().mockReturnValue(builder);
    setUpdateResolved({ data: [], error: null });
    setReadResolved({ data: null, error: null });
  };

  reset();
  const from = vi.fn().mockReturnValue(builder);

  return {
    from,
    builder,
    reset,
    setUpdateResolved,
    setUpdateRejected,
    setReadResolved,
    setReadRejected,
  };
});

vi.mock('../../src/lib/supabase', () => ({
  supabase: { from: sb.from },
}));

import { markGymOnboarded } from '../../src/lib/gym';

const gymRow = {
  id: 'g-1',
  name: 'Iron Temple',
  owner_email: 'a@b',
  owner_phone: '+919820014523',
  plan_type: 'free',
  country: 'IN',
  currency: 'INR',
  created_at: '2026-01-01T00:00:00Z',
  onboarded_at: null as string | null,
};

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

// ─── client-side validation ────────────────────────────────────────────────

describe('markGymOnboarded — client-side validation', () => {
  it('rejects empty gym id without hitting Supabase', async () => {
    const result = await markGymOnboarded('');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });
});

// ─── happy path ────────────────────────────────────────────────────────────

describe('markGymOnboarded — happy path', () => {
  it('writes the timestamp and returns the row when onboarded_at was NULL', async () => {
    const updated = { ...gymRow, onboarded_at: '2026-05-25T10:00:00Z' };
    sb.setUpdateResolved({ data: [updated], error: null });

    const result = await markGymOnboarded('g-1');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.onboarded_at).toBe('2026-05-25T10:00:00Z');
    expect(sb.from).toHaveBeenCalledWith('gyms');
    expect(sb.builder.update).toHaveBeenCalledTimes(1);
    // Confirm the .is('onboarded_at', null) guard is in the chain so we
    // never overwrite an existing timestamp.
    expect(sb.builder.is).toHaveBeenCalledWith('onboarded_at', null);
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'g-1');
    // Update path -- no fallback read fired.
    expect(
      (sb.builder.single as ReturnType<typeof vi.fn>),
    ).not.toHaveBeenCalled();
  });

  it('sends an ISO-8601 timestamp on the update payload', async () => {
    const updated = { ...gymRow, onboarded_at: '2026-05-25T10:00:00Z' };
    sb.setUpdateResolved({ data: [updated], error: null });

    await markGymOnboarded('g-1');

    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as { onboarded_at: string };
    expect(payload.onboarded_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/,
    );
  });
});

// ─── idempotency ───────────────────────────────────────────────────────────

describe('markGymOnboarded — idempotency', () => {
  it('returns the existing row without re-writing when already onboarded', async () => {
    const already = { ...gymRow, onboarded_at: '2026-01-15T08:00:00Z' };
    // Update matches 0 rows because the .is(null) guard filters out the
    // already-onboarded gym.
    sb.setUpdateResolved({ data: [], error: null });
    // Fallback read returns the existing row.
    sb.setReadResolved({ data: already, error: null });

    const result = await markGymOnboarded('g-1');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.onboarded_at).toBe('2026-01-15T08:00:00Z');
    expect(sb.builder.update).toHaveBeenCalledTimes(1);
    expect(sb.builder.single).toHaveBeenCalledTimes(1);
  });
});

// ─── error mapping ─────────────────────────────────────────────────────────

describe('markGymOnboarded — error mapping', () => {
  it('returns not_found when both update (0 rows) and the fallback read miss (foreign / non-existent gym)', async () => {
    sb.setUpdateResolved({ data: [], error: null });
    sb.setReadResolved({
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    });

    const result = await markGymOnboarded('g-99');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps an explicit 42501 RLS denial on UPDATE to forbidden', async () => {
    sb.setUpdateResolved({
      data: null,
      error: { code: '42501', message: 'row-level security policy violated' },
    });

    const result = await markGymOnboarded('g-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
    // Fallback read must not fire when the update itself errored.
    expect(sb.builder.single).not.toHaveBeenCalled();
  });

  it('maps a fetch rejection on UPDATE to network', async () => {
    sb.setUpdateRejected(new Error('Failed to fetch'));

    const result = await markGymOnboarded('g-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('maps a fetch rejection on the fallback READ to network', async () => {
    sb.setUpdateResolved({ data: [], error: null });
    sb.setReadRejected(new Error('Failed to fetch'));

    const result = await markGymOnboarded('g-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('returns not_found when the fallback read resolves with data=null but no error', async () => {
    sb.setUpdateResolved({ data: [], error: null });
    sb.setReadResolved({ data: null, error: null });

    const result = await markGymOnboarded('g-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });
});
