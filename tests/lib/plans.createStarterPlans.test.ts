import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same chainable Supabase mock pattern as tests/lib/plans.test.ts. The batch
// insert chain ends on .select() (no .single()) and is awaited directly via
// builder.then.
const sb = vi.hoisted(() => {
  type ChainResult = { data?: unknown; error?: unknown; count?: unknown };

  const builder: Record<string, unknown> = {};

  const setResolved = (value: ChainResult) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.resolve(value).then(onFulfilled, onRejected);
    (builder as { single: ReturnType<typeof vi.fn> }).single = vi.fn().mockResolvedValue(value);
  };

  const setRejected = (error: unknown) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.reject(error).then(onFulfilled, onRejected);
    (builder as { single: ReturnType<typeof vi.fn> }).single = vi.fn().mockRejectedValue(error);
  };

  const reset = () => {
    builder.select = vi.fn().mockReturnValue(builder);
    builder.insert = vi.fn().mockReturnValue(builder);
    builder.update = vi.fn().mockReturnValue(builder);
    builder.delete = vi.fn().mockReturnValue(builder);
    builder.eq = vi.fn().mockReturnValue(builder);
    builder.order = vi.fn().mockReturnValue(builder);
    setResolved({ data: null, error: null, count: null });
  };

  reset();
  const from = vi.fn().mockReturnValue(builder);

  return { from, builder, reset, setResolved, setRejected };
});

vi.mock('../../src/lib/supabase', () => ({
  supabase: { from: sb.from },
}));

import {
  STARTER_PLANS,
  createStarterPlans,
} from '../../src/lib/plans';

const starterRows = [
  {
    id: 'p-1',
    gym_id: 'gym-1',
    name: 'Monthly',
    duration_days: 30,
    price: 1500,
    created_at: '2026-05-26T00:00:00Z',
    updated_at: '2026-05-26T00:00:00Z',
  },
  {
    id: 'p-2',
    gym_id: 'gym-1',
    name: 'Quarterly',
    duration_days: 90,
    price: 4000,
    created_at: '2026-05-26T00:00:00Z',
    updated_at: '2026-05-26T00:00:00Z',
  },
  {
    id: 'p-3',
    gym_id: 'gym-1',
    name: 'Yearly',
    duration_days: 365,
    price: 14000,
    created_at: '2026-05-26T00:00:00Z',
    updated_at: '2026-05-26T00:00:00Z',
  },
];

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

describe('STARTER_PLANS constant', () => {
  it('ships the documented Monthly / Quarterly / Yearly trio in INR placeholder prices', () => {
    expect(STARTER_PLANS).toEqual([
      { name: 'Monthly', durationDays: 30, price: 1500 },
      { name: 'Quarterly', durationDays: 90, price: 4000 },
      { name: 'Yearly', durationDays: 365, price: 14000 },
    ]);
  });
});

describe('createStarterPlans — validation', () => {
  it('rejects empty gymId without hitting supabase', async () => {
    const result = await createStarterPlans('');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.insert).not.toHaveBeenCalled();
  });
});

describe('createStarterPlans — happy path', () => {
  it('inserts all three rows in one batch and returns them', async () => {
    sb.setResolved({ data: starterRows, error: null });
    const result = await createStarterPlans('gym-1');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toHaveLength(3);

    expect(sb.from).toHaveBeenCalledWith('plans');
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual([
      { gym_id: 'gym-1', name: 'Monthly', duration_days: 30, price: 1500 },
      { gym_id: 'gym-1', name: 'Quarterly', duration_days: 90, price: 4000 },
      { gym_id: 'gym-1', name: 'Yearly', duration_days: 365, price: 14000 },
    ]);
    expect(sb.builder.select).toHaveBeenCalled();
  });

  it('stamps gym_id from the input on every row', async () => {
    sb.setResolved({ data: starterRows, error: null });
    await createStarterPlans('gym-42');
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0] as Array<{
      gym_id: string;
    }>;
    for (const row of payload) {
      expect(row.gym_id).toBe('gym-42');
    }
  });
});

describe('createStarterPlans — supabase error mapping', () => {
  it('maps 23505 (unique violation) to name_already_used — gym already seeded', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    const result = await createStarterPlans('gym-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('name_already_used');
  });

  it('maps 42501 (RLS denial) to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const result = await createStarterPlans('gym-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await createStarterPlans('gym-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('treats empty data without error as unknown (defensive — should never happen with .select())', async () => {
    sb.setResolved({ data: [], error: null });
    const result = await createStarterPlans('gym-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('treats null data without error as unknown', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await createStarterPlans('gym-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });
});
