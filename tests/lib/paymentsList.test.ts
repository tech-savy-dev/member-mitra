import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same chainable Supabase mock pattern as tests/lib/plans.test.ts.
// listPayments awaits the `.order()` chain directly, so we drive resolution
// via `builder.then` (no `.single()` involved).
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
    setResolved({ data: null, error: null });
  };

  reset();
  const from = vi.fn().mockReturnValue(builder);

  return { from, builder, reset, setResolved, setRejected };
});

vi.mock('../../src/lib/supabase', () => ({
  supabase: { from: sb.from },
}));

import { listPayments } from '../../src/lib/paymentsList';

const paymentRow = {
  id: 'pay-1',
  gym_id: 'gym-1',
  member_id: 'mem-1',
  plan_id: 'plan-1',
  amount_paise: 150000,
  currency: 'INR',
  status: 'paid',
  method: 'cash',
  provider: null,
  provider_link_id: null,
  provider_payment_id: null,
  short_url: null,
  reference_id: null,
  expires_at: null,
  paid_on: '2026-05-15',
  created_at: '2026-05-15T10:00:00Z',
  updated_at: '2026-05-15T10:00:00Z',
  members: { name: 'Asha Patel' },
  plans: { name: 'Monthly' },
};

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

describe('listPayments', () => {
  it('returns rows joined with members + plans, ordered by created_at desc', async () => {
    sb.setResolved({ data: [paymentRow], error: null });
    const result = await listPayments();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toHaveLength(1);
      expect(result.data[0].members?.name).toBe('Asha Patel');
      expect(result.data[0].plans?.name).toBe('Monthly');
    }
    expect(sb.from).toHaveBeenCalledWith('payments');
    expect(sb.builder.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('requests the joined projection (members + plans relationship selects)', async () => {
    sb.setResolved({ data: [], error: null });
    await listPayments();
    const selectArg = (sb.builder.select as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(selectArg).toMatch(/members:member_id\s*\(\s*name\s*\)/);
    expect(selectArg).toMatch(/plans:plan_id\s*\(\s*name\s*\)/);
  });

  it('returns empty array when no rows', async () => {
    sb.setResolved({ data: [], error: null });
    const result = await listPayments();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('returns empty array when data is null', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await listPayments();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('maps RLS denial to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const result = await listPayments();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps generic supabase error to unknown', async () => {
    sb.setResolved({ data: null, error: { code: '500', message: 'kaboom' } });
    const result = await listPayments();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('maps fetch failure to network with the canonical friendly message', async () => {
    // Step 12.3b: the safeFetch wrapper substitutes a user-friendly message
    // on network failures so every lib surfaces the same string. The raw
    // "Failed to fetch" no longer leaks to the UI.
    sb.setRejected(new Error('Failed to fetch'));
    const result = await listPayments();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('network');
      expect(result.error.message).toMatch(/could not reach the server/i);
    }
  });

  it('surfaces row with null plan (plan deleted, ON DELETE SET NULL) without crashing', async () => {
    sb.setResolved({
      data: [{ ...paymentRow, plan_id: null, plans: null }],
      error: null,
    });
    const result = await listPayments();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data[0].plans).toBeNull();
      expect(result.data[0].members?.name).toBe('Asha Patel');
    }
  });
});
