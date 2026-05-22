import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same chainable supabase mock pattern; getDashboardAggregates awaits
// `.from(...).select(...).or(...)` directly so we drive on `builder.then`.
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
    builder.or = vi.fn().mockReturnValue(builder);
    setResolved({ data: null, error: null });
  };

  reset();
  const from = vi.fn().mockReturnValue(builder);
  return { from, builder, reset, setResolved, setRejected };
});

vi.mock('../../src/lib/supabase', () => ({ supabase: { from: sb.from } }));

import {
  deriveAggregates,
  getDashboardAggregates,
  monthStartYMD,
} from '../../src/lib/paymentsAggregates';

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

describe('monthStartYMD', () => {
  it('returns the first-of-month YMD for any IST today', () => {
    expect(monthStartYMD('2026-05-15')).toBe('2026-05-01');
    expect(monthStartYMD('2026-01-31')).toBe('2026-01-01');
    expect(monthStartYMD('2025-12-01')).toBe('2025-12-01');
  });
});

describe('deriveAggregates (pure)', () => {
  const SCOPE = {
    monthStartYMD: '2026-05-01',
    todayYMD: '2026-05-15',
    breakdownStartYMD: '2026-04-15',
  };

  it('returns zeros when no rows', () => {
    expect(deriveAggregates([], SCOPE)).toEqual({
      monthlyRevenuePaise: 0,
      pendingPaise: 0,
      methodBreakdown: [],
    });
  });

  it('sums pending separately from paid', () => {
    const result = deriveAggregates(
      [
        { amount_paise: 100000, status: 'pending', method: 'razorpay', paid_on: null },
        { amount_paise: 200000, status: 'pending', method: 'razorpay', paid_on: null },
        { amount_paise: 50000, status: 'paid', method: 'cash', paid_on: '2026-05-10' },
      ],
      SCOPE,
    );
    expect(result.pendingPaise).toBe(300000);
    expect(result.monthlyRevenuePaise).toBe(50000);
  });

  it('only counts paid rows inside the [monthStart, today] window for monthly revenue', () => {
    const result = deriveAggregates(
      [
        // In-window
        { amount_paise: 100000, status: 'paid', method: 'razorpay', paid_on: '2026-05-01' },
        { amount_paise: 200000, status: 'paid', method: 'cash', paid_on: '2026-05-15' },
        // Out-of-window (last month)
        { amount_paise: 999999, status: 'paid', method: 'cash', paid_on: '2026-04-30' },
        // Out-of-window (future, shouldn't happen but defensive)
        { amount_paise: 999999, status: 'paid', method: 'cash', paid_on: '2026-05-16' },
      ],
      SCOPE,
    );
    expect(result.monthlyRevenuePaise).toBe(300000);
  });

  it('skips paid rows with null paid_on (data oddity, never crashes)', () => {
    const result = deriveAggregates(
      [{ amount_paise: 50000, status: 'paid', method: 'cash', paid_on: null }],
      SCOPE,
    );
    expect(result.monthlyRevenuePaise).toBe(0);
  });

  it('ignores expired / cancelled / failed for both revenue and pending', () => {
    const result = deriveAggregates(
      [
        { amount_paise: 100000, status: 'expired', method: 'razorpay', paid_on: null },
        { amount_paise: 200000, status: 'cancelled', method: 'razorpay', paid_on: null },
        { amount_paise: 300000, status: 'failed', method: 'razorpay', paid_on: null },
      ],
      SCOPE,
    );
    expect(result.monthlyRevenuePaise).toBe(0);
    expect(result.pendingPaise).toBe(0);
    expect(result.methodBreakdown).toEqual([]);
  });

  it('breakdown counts paid rows by method label and normalizes to percentages', () => {
    // 4 paid rows in breakdown window: 2 cash, 1 razorpay, 1 upi
    const result = deriveAggregates(
      [
        { amount_paise: 50000, status: 'paid', method: 'cash', paid_on: '2026-05-10' },
        { amount_paise: 50000, status: 'paid', method: 'cash', paid_on: '2026-04-20' },
        { amount_paise: 50000, status: 'paid', method: 'razorpay', paid_on: '2026-05-01' },
        { amount_paise: 50000, status: 'paid', method: 'upi', paid_on: '2026-04-25' },
      ],
      SCOPE,
    );
    // 2/4 = 50%, 1/4 = 25%, 1/4 = 25%. Sorted descending.
    expect(result.methodBreakdown[0]).toEqual({ method: 'Cash', value: 50 });
    expect(result.methodBreakdown).toHaveLength(3);
    const total = result.methodBreakdown.reduce((acc, s) => acc + s.value, 0);
    expect(total).toBe(100);
  });

  it('breakdown excludes rows outside the breakdown window', () => {
    const result = deriveAggregates(
      [
        // Inside breakdown window
        { amount_paise: 50000, status: 'paid', method: 'cash', paid_on: '2026-05-01' },
        // Outside breakdown window (before breakdownStart)
        { amount_paise: 50000, status: 'paid', method: 'razorpay', paid_on: '2026-04-01' },
      ],
      SCOPE,
    );
    // Only the in-window row -> 100% cash, razorpay absent.
    expect(result.methodBreakdown).toEqual([{ method: 'Cash', value: 100 }]);
  });

  it('null method on a paid row is labeled "Other" (data oddity defense)', () => {
    const result = deriveAggregates(
      [{ amount_paise: 50000, status: 'paid', method: null, paid_on: '2026-05-10' }],
      SCOPE,
    );
    expect(result.methodBreakdown).toEqual([{ method: 'Other', value: 100 }]);
  });
});

describe('getDashboardAggregates (RPC)', () => {
  const input = { monthStartYMD: '2026-05-01', todayYMD: '2026-05-15' };

  it('queries payments and derives aggregates from the result', async () => {
    sb.setResolved({
      data: [
        { amount_paise: 100000, status: 'paid', method: 'cash', paid_on: '2026-05-10' },
        { amount_paise: 50000, status: 'pending', method: 'razorpay', paid_on: null },
      ],
      error: null,
    });
    const result = await getDashboardAggregates(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.monthlyRevenuePaise).toBe(100000);
      expect(result.data.pendingPaise).toBe(50000);
      expect(result.data.methodBreakdown[0]).toEqual({ method: 'Cash', value: 100 });
    }
    expect(sb.from).toHaveBeenCalledWith('payments');
    // The .or() filter must reference both status branches + the paid_on range.
    const orArg = (sb.builder.or as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(orArg).toMatch(/status\.eq\.pending/);
    expect(orArg).toMatch(/status\.eq\.paid/);
    expect(orArg).toMatch(/paid_on\.gte/);
    expect(orArg).toMatch(/paid_on\.lte\.2026-05-15/);
  });

  it('returns zeros when no rows', async () => {
    sb.setResolved({ data: [], error: null });
    const result = await getDashboardAggregates(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.monthlyRevenuePaise).toBe(0);
      expect(result.data.pendingPaise).toBe(0);
      expect(result.data.methodBreakdown).toEqual([]);
    }
  });

  it('maps RLS denial to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const result = await getDashboardAggregates(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await getDashboardAggregates(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});
