import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same chainable Supabase mock pattern as tests/lib/members.test.ts. List/delete
// chains end on .order()/.eq() and are awaited directly (driven via builder.then).
// Insert/update chains end on .single() (driven via builder.single).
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
  createPlan,
  deletePlan,
  listPlans,
  updatePlan,
} from '../../src/lib/plans';

const validInput = {
  gymId: 'gym-1',
  name: 'Monthly',
  durationDays: 30,
  priceInr: 1500,
};

const planRow = {
  id: 'p-1',
  gym_id: 'gym-1',
  name: 'Monthly',
  duration_days: 30,
  price_inr: 1500,
  created_at: '2026-05-15T00:00:00Z',
  updated_at: '2026-05-15T00:00:00Z',
};

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

// ─── listPlans ─────────────────────────────────────────────────────────────

describe('listPlans', () => {
  it('returns rows ordered by created_at desc', async () => {
    sb.setResolved({ data: [planRow], error: null });
    const result = await listPlans();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([planRow]);
    expect(sb.from).toHaveBeenCalledWith('plans');
    expect(sb.builder.select).toHaveBeenCalledWith('*');
    expect(sb.builder.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('returns empty array when no rows', async () => {
    sb.setResolved({ data: [], error: null });
    const result = await listPlans();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('returns empty array when data is null', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await listPlans();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('maps supabase error to friendly message', async () => {
    sb.setResolved({ data: null, error: { code: '500', message: 'kaboom' } });
    const result = await listPlans();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await listPlans();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});

// ─── createPlan — client-side validation ───────────────────────────────────

describe('createPlan — client-side validation', () => {
  it('rejects missing gymId', async () => {
    const result = await createPlan({ ...validInput, gymId: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.insert).not.toHaveBeenCalled();
  });

  it('rejects empty name', async () => {
    const result = await createPlan({ ...validInput, name: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects whitespace-only name', async () => {
    const result = await createPlan({ ...validInput, name: '   ' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects zero duration_days', async () => {
    const result = await createPlan({ ...validInput, durationDays: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_duration');
  });

  it('rejects negative duration_days', async () => {
    const result = await createPlan({ ...validInput, durationDays: -7 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_duration');
  });

  it('rejects fractional duration_days', async () => {
    const result = await createPlan({ ...validInput, durationDays: 30.5 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_duration');
  });

  it('rejects NaN duration_days', async () => {
    const result = await createPlan({ ...validInput, durationDays: NaN });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_duration');
  });

  it('rejects negative price_inr', async () => {
    const result = await createPlan({ ...validInput, priceInr: -100 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_price');
  });

  it('rejects fractional price_inr', async () => {
    const result = await createPlan({ ...validInput, priceInr: 999.5 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_price');
  });

  it('accepts price_inr = 0 (free trial)', async () => {
    sb.setResolved({ data: { ...planRow, price_inr: 0, name: 'Free trial' }, error: null });
    const result = await createPlan({ ...validInput, name: 'Free trial', priceInr: 0 });
    expect(result.ok).toBe(true);
  });
});

// ─── createPlan — happy path ───────────────────────────────────────────────

describe('createPlan — happy path', () => {
  it('returns the inserted row', async () => {
    sb.setResolved({ data: planRow, error: null });
    const result = await createPlan(validInput);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.id).toBe('p-1');
  });

  it('trims name before insert', async () => {
    sb.setResolved({ data: planRow, error: null });
    await createPlan({ ...validInput, name: '  Monthly  ' });
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.name).toBe('Monthly');
  });

  it('passes gym_id from input', async () => {
    sb.setResolved({ data: planRow, error: null });
    await createPlan(validInput);
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.gym_id).toBe('gym-1');
  });

  it('maps camelCase input to snake_case columns', async () => {
    sb.setResolved({ data: planRow, error: null });
    await createPlan(validInput);
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({
      gym_id: 'gym-1',
      name: 'Monthly',
      duration_days: 30,
      price_inr: 1500,
    });
  });
});

// ─── createPlan — supabase error mapping ───────────────────────────────────

describe('createPlan — supabase error mapping', () => {
  it('maps 23505 (unique violation) to name_already_used', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint "plans_gym_name_key"' },
    });
    const result = await createPlan(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('name_already_used');
  });

  it('maps 42501 (RLS denial) to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const result = await createPlan(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await createPlan(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('treats null data without error as unknown', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await createPlan(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });
});

// ─── updatePlan ────────────────────────────────────────────────────────────

describe('updatePlan', () => {
  it('rejects empty id', async () => {
    const result = await updatePlan('', { name: 'Renamed' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects empty patch', async () => {
    const result = await updatePlan('p-1', {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('only sends defined keys (no accidental null-outs)', async () => {
    sb.setResolved({ data: planRow, error: null });
    await updatePlan('p-1', { name: 'Renamed' });
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({ name: 'Renamed' });
    expect(payload).not.toHaveProperty('duration_days');
    expect(payload).not.toHaveProperty('price_inr');
  });

  it('trims name in patch', async () => {
    sb.setResolved({ data: planRow, error: null });
    await updatePlan('p-1', { name: '  Quarterly  ' });
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.name).toBe('Quarterly');
  });

  it('rejects invalid duration in patch', async () => {
    const result = await updatePlan('p-1', { durationDays: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_duration');
  });

  it('rejects invalid price in patch', async () => {
    const result = await updatePlan('p-1', { priceInr: -1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_price');
  });

  it('allows updating just the price (incl. dropping to 0)', async () => {
    sb.setResolved({ data: { ...planRow, price_inr: 0 }, error: null });
    await updatePlan('p-1', { priceInr: 0 });
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({ price_inr: 0 });
  });

  it('maps PGRST116 to not_found', async () => {
    sb.setResolved({
      data: null,
      error: { code: 'PGRST116', message: 'Results contain 0 rows' },
    });
    const result = await updatePlan('p-1', { name: 'Renamed' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps 23505 to name_already_used (renaming to a taken name)', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23505', message: 'duplicate key value' },
    });
    const result = await updatePlan('p-1', { name: 'Quarterly' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('name_already_used');
  });

  it('returns the updated row on success', async () => {
    sb.setResolved({ data: { ...planRow, name: 'Renamed' }, error: null });
    const result = await updatePlan('p-1', { name: 'Renamed' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.name).toBe('Renamed');
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'p-1');
  });
});

// ─── deletePlan ────────────────────────────────────────────────────────────

describe('deletePlan', () => {
  it('rejects empty id', async () => {
    const result = await deletePlan('');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.delete).not.toHaveBeenCalled();
  });

  it('returns ok when row is deleted', async () => {
    sb.setResolved({ data: null, error: null, count: 1 });
    const result = await deletePlan('p-1');
    expect(result.ok).toBe(true);
    expect(sb.builder.delete).toHaveBeenCalledWith({ count: 'exact' });
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'p-1');
  });

  it('maps count=0 to not_found (covers wrong id or RLS hiding the row)', async () => {
    sb.setResolved({ data: null, error: null, count: 0 });
    const result = await deletePlan('p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps supabase error', async () => {
    sb.setResolved({
      data: null,
      error: { code: '500', message: 'boom' },
      count: null,
    });
    const result = await deletePlan('p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await deletePlan('p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});
