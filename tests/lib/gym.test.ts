import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mirrors tests/lib/plans.test.ts. Update chain ends on .single(); list chains
// end on .eq()/.order() and are awaited directly. Step 12.1 only exercises
// .update().eq().select().single() so the matrix is small.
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

import { normalizeE164, updateOwnerPhone } from '../../src/lib/gym';

const gymRow = {
  id: 'g-1',
  name: 'Iron Temple',
  owner_email: 'a@b',
  owner_phone: '+919820014523',
  plan_type: 'free',
  country: 'IN',
  currency: 'INR',
  created_at: '2026-01-01T00:00:00Z',
};

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

// ─── normalizeE164 ─────────────────────────────────────────────────────────

describe('normalizeE164', () => {
  it('accepts already-E.164 Indian numbers verbatim', () => {
    expect(normalizeE164('+919820014523')).toBe('+919820014523');
  });

  it('accepts already-E.164 numbers from any country (column CHECK is country-agnostic)', () => {
    expect(normalizeE164('+14155551234')).toBe('+14155551234');
    expect(normalizeE164('+447911123456')).toBe('+447911123456');
  });

  it('strips spaces / dashes / parens / dots before validating', () => {
    expect(normalizeE164('+91 98200 14523')).toBe('+919820014523');
    expect(normalizeE164('+91-98200-14523')).toBe('+919820014523');
    expect(normalizeE164('(+91) 98200.14523')).toBe('+919820014523');
  });

  it('prefixes the default +91 dial code for bare 10-digit input', () => {
    expect(normalizeE164('9820014523')).toBe('+919820014523');
  });

  it('strips a leading 0 and synthesises +91 for 11-digit domestic input', () => {
    expect(normalizeE164('09820014523')).toBe('+919820014523');
  });

  it("turns raw '91XXXXXXXXXX' into +91XXXXXXXXXX", () => {
    expect(normalizeE164('919820014523')).toBe('+919820014523');
  });

  it('rejects empty / whitespace input', () => {
    expect(normalizeE164('')).toBeNull();
    expect(normalizeE164('   ')).toBeNull();
  });

  it('rejects a number that starts with +0 (country codes never start with 0)', () => {
    expect(normalizeE164('+09820014523')).toBeNull();
  });

  it('rejects a number that is too short for E.164 (< 7 digits after +)', () => {
    expect(normalizeE164('+91123')).toBeNull();
  });

  it('rejects a number that is too long for E.164 (> 15 digits after +)', () => {
    expect(normalizeE164('+9198200145230000')).toBeNull();
  });

  it('rejects letters in the input', () => {
    expect(normalizeE164('+91hello9820014523')).toBeNull();
  });

  it('rejects an 8-digit bare local number (does not match any synthesis rule)', () => {
    expect(normalizeE164('98200145')).toBeNull();
  });
});

// ─── updateOwnerPhone ──────────────────────────────────────────────────────

describe('updateOwnerPhone — client-side validation', () => {
  it('rejects empty gym id', async () => {
    const result = await updateOwnerPhone('', '+919820014523');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('rejects empty phone', async () => {
    const result = await updateOwnerPhone('g-1', '');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only phone', async () => {
    const result = await updateOwnerPhone('g-1', '   ');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('rejects malformed phone before round-trip', async () => {
    const result = await updateOwnerPhone('g-1', '+0');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_phone');
    expect(sb.from).not.toHaveBeenCalled();
  });
});

describe('updateOwnerPhone — happy path', () => {
  it('normalizes a 10-digit bare number to E.164 before saving', async () => {
    sb.setResolved({ data: { ...gymRow, owner_phone: '+919820014523' }, error: null });
    const result = await updateOwnerPhone('g-1', '9820014523');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.owner_phone).toBe('+919820014523');
    expect(sb.from).toHaveBeenCalledWith('gyms');
    expect(sb.builder.update).toHaveBeenCalledWith({ owner_phone: '+919820014523' });
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'g-1');
  });

  it('forwards an already-E.164 number verbatim', async () => {
    sb.setResolved({ data: { ...gymRow, owner_phone: '+14155551234' }, error: null });
    const result = await updateOwnerPhone('g-1', '+14155551234');
    expect(result.ok).toBe(true);
    expect(sb.builder.update).toHaveBeenCalledWith({ owner_phone: '+14155551234' });
  });
});

describe('updateOwnerPhone — error mapping', () => {
  it('maps Postgres CHECK violation (23514) to invalid_phone', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23514', message: 'new row violates check constraint' },
    });
    const result = await updateOwnerPhone('g-1', '+919820014523');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_phone');
  });

  it('maps RLS denial (42501) to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'row-level security policy violated' },
    });
    const result = await updateOwnerPhone('g-1', '+919820014523');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps PGRST116 (no rows) to not_found', async () => {
    sb.setResolved({
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    });
    const result = await updateOwnerPhone('g-1', '+919820014523');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps fetch rejection to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await updateOwnerPhone('g-1', '+919820014523');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('returns not_found when update succeeds but Supabase returns no row', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await updateOwnerPhone('g-1', '+919820014523');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });
});
