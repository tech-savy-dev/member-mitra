import { beforeEach, describe, expect, it, vi } from 'vitest';

// Chainable Supabase mock for the .update().eq().select().single() chain.
// Mirrors tests/lib/gym.test.ts (updateOwnerPhone shape).
const sb = vi.hoisted(() => {
  type ChainResult = { data?: unknown; error?: unknown };

  const builder: Record<string, unknown> = {};

  const setResolved = (value: ChainResult) => {
    (builder as { single: ReturnType<typeof vi.fn> }).single = vi
      .fn()
      .mockResolvedValue(value);
  };
  const setRejected = (error: unknown) => {
    (builder as { single: ReturnType<typeof vi.fn> }).single = vi
      .fn()
      .mockRejectedValue(error);
  };

  const reset = () => {
    builder.select = vi.fn().mockReturnValue(builder);
    builder.update = vi.fn().mockReturnValue(builder);
    builder.eq = vi.fn().mockReturnValue(builder);
    setResolved({ data: null, error: null });
  };

  reset();
  const from = vi.fn().mockReturnValue(builder);

  return { from, builder, reset, setResolved, setRejected };
});

vi.mock('../../src/lib/supabase', () => ({
  supabase: { from: sb.from },
}));

import { GYM_NAME_MAX_LENGTH, updateGymName } from '../../src/lib/gym';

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

describe('updateGymName — client-side validation', () => {
  it('rejects empty gym id without hitting Supabase', async () => {
    const result = await updateGymName('', 'Iron Temple');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('rejects empty name', async () => {
    const result = await updateGymName('g-1', '');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only name', async () => {
    const result = await updateGymName('g-1', '   ');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('rejects names longer than GYM_NAME_MAX_LENGTH', async () => {
    const tooLong = 'a'.repeat(GYM_NAME_MAX_LENGTH + 1);
    const result = await updateGymName('g-1', tooLong);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_name');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('accepts names exactly GYM_NAME_MAX_LENGTH long', async () => {
    const limit = 'a'.repeat(GYM_NAME_MAX_LENGTH);
    sb.setResolved({ data: { ...gymRow, name: limit }, error: null });
    const result = await updateGymName('g-1', limit);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.name).toBe(limit);
  });
});

// ─── happy path ────────────────────────────────────────────────────────────

describe('updateGymName — happy path', () => {
  it('trims surrounding whitespace before saving', async () => {
    sb.setResolved({ data: { ...gymRow, name: 'Iron Temple' }, error: null });
    const result = await updateGymName('g-1', '  Iron Temple  ');
    expect(result.ok).toBe(true);
    expect(sb.from).toHaveBeenCalledWith('gyms');
    expect(sb.builder.update).toHaveBeenCalledWith({ name: 'Iron Temple' });
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'g-1');
  });

  it('returns the updated gym row on success', async () => {
    const updated = { ...gymRow, name: 'Iron Temple Pune' };
    sb.setResolved({ data: updated, error: null });
    const result = await updateGymName('g-1', 'Iron Temple Pune');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.name).toBe('Iron Temple Pune');
  });
});

// ─── error mapping ─────────────────────────────────────────────────────────

describe('updateGymName — error mapping', () => {
  it('maps RLS denial (42501) to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'row-level security policy violated' },
    });
    const result = await updateGymName('g-1', 'Iron Temple');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps PGRST116 (no rows) to not_found', async () => {
    sb.setResolved({
      data: null,
      error: {
        code: 'PGRST116',
        message: 'JSON object requested, multiple (or no) rows returned',
      },
    });
    const result = await updateGymName('g-1', 'Iron Temple');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps a CHECK violation (23514) to invalid_name (not invalid_phone)', async () => {
    // Defensive: client validation rejects empty input before the round-trip,
    // so a CHECK violation only fires if a future DB constraint is added.
    // When it does, the message must be name-flavored, not the shared
    // toGymError default (which is phone-flavored).
    sb.setResolved({
      data: null,
      error: { code: '23514', message: 'new row violates check constraint' },
    });
    const result = await updateGymName('g-1', 'Iron Temple');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('invalid_name');
      expect(result.error.message.toLowerCase()).not.toContain('phone');
    }
  });

  it('maps a fetch rejection to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await updateGymName('g-1', 'Iron Temple');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('returns not_found when update succeeds but Supabase returns no row', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await updateGymName('g-1', 'Iron Temple');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });
});
