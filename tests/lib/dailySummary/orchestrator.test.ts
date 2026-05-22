import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addDaysYMD,
  aggregatePaid,
  computeGymSummary,
  type ComputeGymSummaryDeps,
  type PaidPaymentRow,
} from '../../../src/lib/dailySummary';

const GYM_ID = 'gym-A';
const AS_OF = '2026-05-19';
const EXPECTED_THROUGH = '2026-05-26'; // AS_OF + 7

type DepOverrides = Partial<ComputeGymSummaryDeps>;
function makeDeps(overrides: DepOverrides = {}): {
  deps: ComputeGymSummaryDeps;
  countMembersJoinedOn: ReturnType<typeof vi.fn>;
  fetchPaidPaymentsOn: ReturnType<typeof vi.fn>;
  countExpiringInWindow: ReturnType<typeof vi.fn>;
} {
  const deps: ComputeGymSummaryDeps = {
    countMembersJoinedOn: vi.fn(async () => 0),
    fetchPaidPaymentsOn: vi.fn(async () => [] as PaidPaymentRow[]),
    countExpiringInWindow: vi.fn(async () => 0),
    ...overrides,
  };
  return {
    deps,
    countMembersJoinedOn: deps.countMembersJoinedOn as ReturnType<typeof vi.fn>,
    fetchPaidPaymentsOn: deps.fetchPaidPaymentsOn as ReturnType<typeof vi.fn>,
    countExpiringInWindow: deps.countExpiringInWindow as ReturnType<typeof vi.fn>,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─── addDaysYMD ───────────────────────────────────────────────────────────

describe('addDaysYMD', () => {
  it('adds within the same month', () => {
    expect(addDaysYMD('2026-05-19', 7)).toBe('2026-05-26');
  });

  it('rolls over month boundary', () => {
    expect(addDaysYMD('2026-05-28', 7)).toBe('2026-06-04');
  });

  it('rolls over year boundary', () => {
    expect(addDaysYMD('2026-12-30', 7)).toBe('2027-01-06');
  });

  it('handles leap-day arithmetic', () => {
    expect(addDaysYMD('2028-02-25', 7)).toBe('2028-03-03');
  });

  it('returns the same date when days=0', () => {
    expect(addDaysYMD('2026-05-19', 0)).toBe('2026-05-19');
  });
});

// ─── aggregatePaid ───────────────────────────────────────────────────────

describe('aggregatePaid', () => {
  it('returns all zeros for an empty list', () => {
    expect(aggregatePaid([])).toEqual({
      count: 0,
      totalPaise: 0,
      byMethod: { razorpay: 0, cash: 0, upi: 0, other: 0 },
    });
  });

  it('sums totalPaise across rows regardless of method', () => {
    const rows: PaidPaymentRow[] = [
      { amount_paise: 100_000, method: 'cash' },
      { amount_paise: 250_000, method: 'razorpay' },
      { amount_paise: 50_000, method: 'upi' },
    ];
    const out = aggregatePaid(rows);
    expect(out.count).toBe(3);
    expect(out.totalPaise).toBe(400_000);
  });

  it('splits paise into the correct method buckets', () => {
    const rows: PaidPaymentRow[] = [
      { amount_paise: 100_000, method: 'cash' },
      { amount_paise: 60_000, method: 'cash' },
      { amount_paise: 250_000, method: 'razorpay' },
      { amount_paise: 50_000, method: 'upi' },
      { amount_paise: 9_000, method: 'other' },
    ];
    expect(aggregatePaid(rows).byMethod).toEqual({
      razorpay: 250_000,
      cash: 160_000,
      upi: 50_000,
      other: 9_000,
    });
  });

  it('coerces null method into the "other" bucket', () => {
    const rows: PaidPaymentRow[] = [
      { amount_paise: 70_000, method: null },
      { amount_paise: 30_000, method: 'other' },
    ];
    const out = aggregatePaid(rows);
    expect(out.byMethod.other).toBe(100_000);
    expect(out.totalPaise).toBe(100_000);
    expect(out.count).toBe(2);
  });

  it('keeps byMethod sums identical to totalPaise (invariant check)', () => {
    const rows: PaidPaymentRow[] = [
      { amount_paise: 100_000, method: 'razorpay' },
      { amount_paise: 200_000, method: 'cash' },
      { amount_paise: 50_000, method: null },
      { amount_paise: 25_000, method: 'upi' },
    ];
    const out = aggregatePaid(rows);
    const methodSum =
      out.byMethod.razorpay +
      out.byMethod.cash +
      out.byMethod.upi +
      out.byMethod.other;
    expect(methodSum).toBe(out.totalPaise);
  });
});

// ─── computeGymSummary: dep wiring ───────────────────────────────────────

describe('computeGymSummary — dep wiring', () => {
  it('passes gymId and asOfDate to every dep', async () => {
    const { deps, countMembersJoinedOn, fetchPaidPaymentsOn, countExpiringInWindow } = makeDeps();
    await computeGymSummary(deps, GYM_ID, AS_OF);

    expect(countMembersJoinedOn).toHaveBeenCalledOnce();
    expect(countMembersJoinedOn).toHaveBeenCalledWith(GYM_ID, AS_OF);
    expect(fetchPaidPaymentsOn).toHaveBeenCalledOnce();
    expect(fetchPaidPaymentsOn).toHaveBeenCalledWith(GYM_ID, AS_OF);
    expect(countExpiringInWindow).toHaveBeenCalledOnce();
    expect(countExpiringInWindow).toHaveBeenCalledWith(GYM_ID, AS_OF, EXPECTED_THROUGH);
  });

  it('fans out the three deps in parallel', async () => {
    // If the deps were awaited sequentially, a slow first dep would block
    // the others. We fire all three concurrently and assert the slow one
    // doesn't gate the fast ones.
    const order: string[] = [];

    const slowExpiring = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 30));
      order.push('expiring');
      return 4;
    });
    const fastJoined = vi.fn(async () => {
      order.push('joined');
      return 1;
    });
    const fastPaid = vi.fn(async () => {
      order.push('paid');
      return [] as PaidPaymentRow[];
    });

    const { deps } = makeDeps({
      countExpiringInWindow: slowExpiring,
      countMembersJoinedOn: fastJoined,
      fetchPaidPaymentsOn: fastPaid,
    });

    await computeGymSummary(deps, GYM_ID, AS_OF);

    // The slow expiring dep resolves last → it appears last in the order
    // log even though it was started first in the Promise.all argument list.
    expect(order[order.length - 1]).toBe('expiring');
  });

  it('propagates rejection from any single dep (fail-fast)', async () => {
    const { deps } = makeDeps({
      fetchPaidPaymentsOn: vi.fn(async () => {
        throw new Error('postgres down');
      }),
    });

    await expect(computeGymSummary(deps, GYM_ID, AS_OF)).rejects.toThrow('postgres down');
  });
});

// ─── computeGymSummary: result shape ─────────────────────────────────────

describe('computeGymSummary — result shape', () => {
  it('returns gymId and asOfDate verbatim', async () => {
    const { deps } = makeDeps();
    const out = await computeGymSummary(deps, GYM_ID, AS_OF);
    expect(out.gymId).toBe(GYM_ID);
    expect(out.asOfDate).toBe(AS_OF);
  });

  it('reflects the joined count returned by the dep', async () => {
    const { deps } = makeDeps({
      countMembersJoinedOn: vi.fn(async () => 3),
    });
    const out = await computeGymSummary(deps, GYM_ID, AS_OF);
    expect(out.membersJoinedToday).toBe(3);
  });

  it('reflects the expiring count returned by the dep', async () => {
    const { deps } = makeDeps({
      countExpiringInWindow: vi.fn(async () => 5),
    });
    const out = await computeGymSummary(deps, GYM_ID, AS_OF);
    expect(out.expiringNext7Days).toBe(5);
  });

  it('aggregates paid payments into count / totalPaise / byMethod', async () => {
    const { deps } = makeDeps({
      fetchPaidPaymentsOn: vi.fn(async () => [
        { amount_paise: 150_000, method: 'razorpay' },
        { amount_paise: 80_000, method: 'cash' },
        { amount_paise: 30_000, method: null },
      ] as PaidPaymentRow[]),
    });
    const out = await computeGymSummary(deps, GYM_ID, AS_OF);
    expect(out.paidToday).toEqual({
      count: 3,
      totalPaise: 260_000,
      byMethod: { razorpay: 150_000, cash: 80_000, upi: 0, other: 30_000 },
    });
  });
});

// ─── computeGymSummary: hasActivity flag ─────────────────────────────────

describe('computeGymSummary — hasActivity', () => {
  it('is false when all three signals are zero', async () => {
    const { deps } = makeDeps();
    const out = await computeGymSummary(deps, GYM_ID, AS_OF);
    expect(out.hasActivity).toBe(false);
  });

  it('is true when only membersJoinedToday > 0', async () => {
    const { deps } = makeDeps({
      countMembersJoinedOn: vi.fn(async () => 1),
    });
    expect((await computeGymSummary(deps, GYM_ID, AS_OF)).hasActivity).toBe(true);
  });

  it('is true when only paidToday.count > 0', async () => {
    const { deps } = makeDeps({
      fetchPaidPaymentsOn: vi.fn(async () => [
        { amount_paise: 100_000, method: 'cash' },
      ] as PaidPaymentRow[]),
    });
    expect((await computeGymSummary(deps, GYM_ID, AS_OF)).hasActivity).toBe(true);
  });

  it('is true when only expiringNext7Days > 0', async () => {
    const { deps } = makeDeps({
      countExpiringInWindow: vi.fn(async () => 2),
    });
    expect((await computeGymSummary(deps, GYM_ID, AS_OF)).hasActivity).toBe(true);
  });
});

// ─── computeGymSummary: asOfDate window math ─────────────────────────────

describe('computeGymSummary — expiry window', () => {
  it('passes asOfDate+7 as the inclusive upper bound', async () => {
    const { deps, countExpiringInWindow } = makeDeps();
    await computeGymSummary(deps, GYM_ID, '2026-12-30');
    expect(countExpiringInWindow).toHaveBeenCalledOnce();
    expect(countExpiringInWindow).toHaveBeenCalledWith(
      GYM_ID,
      '2026-12-30',
      '2027-01-06',
    );
  });
});
