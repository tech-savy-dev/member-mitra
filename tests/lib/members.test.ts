import { beforeEach, describe, expect, it, vi } from 'vitest';

// Chainable Supabase query-builder mock. Every chain method returns the same
// builder. List/delete chains end on `.order()` / `.eq()` and are awaited
// directly -- we drive those via `builder.then`. Insert/update chains end on
// `.single()`, which we drive via `builder.single`.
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
  createMember,
  deleteMember,
  listMembers,
  normalizePhone,
  updateMember,
} from '../../src/lib/members';

const validInput = {
  gymId: 'gym-1',
  name: 'Rohan Sharma',
  phone: '9820014523',
  email: 'rohan@example.com',
};

const memberRow = {
  id: 'm-1',
  gym_id: 'gym-1',
  name: 'Rohan Sharma',
  phone: '+919820014523',
  email: 'rohan@example.com',
  joined_on: '2026-05-15',
  plan_id: null,
  current_expiry_date: null,
  status: 'active',
  created_at: '2026-05-15T00:00:00Z',
  updated_at: '2026-05-15T00:00:00Z',
};

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  sb.from.mockReturnValue(sb.builder);
});

// ─── normalizePhone ────────────────────────────────────────────────────────

describe('normalizePhone', () => {
  it('passes through canonical +91XXXXXXXXXX', () => {
    expect(normalizePhone('+919820014523')).toBe('+919820014523');
  });

  it('adds +91 to bare 10-digit number', () => {
    expect(normalizePhone('9820014523')).toBe('+919820014523');
  });

  it('strips leading 0 from 11-digit number', () => {
    expect(normalizePhone('09820014523')).toBe('+919820014523');
  });

  it('adds + to 91-prefixed 12-digit number', () => {
    expect(normalizePhone('919820014523')).toBe('+919820014523');
  });

  it('strips spaces, dashes, parens, and dots', () => {
    expect(normalizePhone('+91 98200-14523')).toBe('+919820014523');
    expect(normalizePhone('(982) 001-4523')).toBe('+919820014523');
    expect(normalizePhone('98200.14523')).toBe('+919820014523');
  });

  it('rejects too-short numbers', () => {
    expect(normalizePhone('98200145')).toBe(null);
  });

  it('rejects too-long numbers', () => {
    expect(normalizePhone('98200145234')).toBe(null);
  });

  it('rejects letters', () => {
    expect(normalizePhone('98200ABCDE')).toBe(null);
  });

  it('rejects empty', () => {
    expect(normalizePhone('')).toBe(null);
  });

  it('rejects non-India country codes', () => {
    expect(normalizePhone('+14155551234')).toBe(null);
  });
});

// ─── listMembers ───────────────────────────────────────────────────────────

describe('listMembers', () => {
  it('returns rows ordered by created_at desc', async () => {
    sb.setResolved({ data: [memberRow], error: null });
    const result = await listMembers();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([memberRow]);
    expect(sb.from).toHaveBeenCalledWith('members');
    expect(sb.builder.select).toHaveBeenCalledWith('*');
    expect(sb.builder.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('returns empty array when no rows', async () => {
    sb.setResolved({ data: [], error: null });
    const result = await listMembers();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('returns empty array when data is null', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await listMembers();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual([]);
  });

  it('maps supabase error to friendly message', async () => {
    sb.setResolved({ data: null, error: { code: '500', message: 'kaboom' } });
    const result = await listMembers();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await listMembers();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});

// ─── createMember — validation ─────────────────────────────────────────────

describe('createMember — client-side validation', () => {
  it('rejects missing gymId', async () => {
    const result = await createMember({ ...validInput, gymId: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.insert).not.toHaveBeenCalled();
  });

  it('rejects empty name', async () => {
    const result = await createMember({ ...validInput, name: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects whitespace-only name', async () => {
    const result = await createMember({ ...validInput, name: '   ' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects missing phone', async () => {
    const result = await createMember({ ...validInput, phone: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects un-normalizable phone', async () => {
    const result = await createMember({ ...validInput, phone: 'abc' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_phone');
  });

  it('rejects invalid email shape', async () => {
    const result = await createMember({ ...validInput, email: 'not-an-email' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_email');
  });

  it('accepts missing email (optional in v1)', async () => {
    sb.setResolved({ data: { ...memberRow, email: null }, error: null });
    const result = await createMember({ ...validInput, email: undefined });
    expect(result.ok).toBe(true);
  });

  it('rejects invalid status value', async () => {
    const result = await createMember({
      ...validInput,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      status: 'banned' as any,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_status');
  });
});

// ─── createMember — happy path ─────────────────────────────────────────────

describe('createMember — happy path', () => {
  it('returns the inserted row', async () => {
    sb.setResolved({ data: memberRow, error: null });
    const result = await createMember(validInput);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.id).toBe('m-1');
  });

  it('normalizes phone before insert', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await createMember({ ...validInput, phone: '98200-14523' });
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.phone).toBe('+919820014523');
  });

  it('trims name and email before insert', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await createMember({
      ...validInput,
      name: '  Rohan Sharma  ',
      email: '  rohan@example.com  ',
    });
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.name).toBe('Rohan Sharma');
    expect(payload.email).toBe('rohan@example.com');
  });

  it('defaults status to active when not provided', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await createMember(validInput);
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.status).toBe('active');
  });

  it('passes gym_id from input', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await createMember(validInput);
    const payload = (sb.builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.gym_id).toBe('gym-1');
  });
});

// ─── createMember — supabase error mapping ─────────────────────────────────

describe('createMember — supabase error mapping', () => {
  it('maps 23505 (unique violation) to phone_already_used', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    const result = await createMember(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('phone_already_used');
  });

  it('maps 42501 (RLS denial) to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const result = await createMember(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps RLS message without code to forbidden', async () => {
    sb.setResolved({
      data: null,
      error: { message: 'new row violates row-level security policy for table "members"' },
    });
    const result = await createMember(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await createMember(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });

  it('maps non-Error throw to unknown', async () => {
    (sb.builder as { single: ReturnType<typeof vi.fn> }).single = vi
      .fn()
      .mockImplementation(() => {
        throw 'string, not an Error';
      });
    const result = await createMember(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('treats null data without error as unknown', async () => {
    sb.setResolved({ data: null, error: null });
    const result = await createMember(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });
});

// ─── updateMember ──────────────────────────────────────────────────────────

describe('updateMember', () => {
  it('rejects empty id', async () => {
    const result = await updateMember('', { name: 'New' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects empty patch', async () => {
    const result = await updateMember('m-1', {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('only sends defined keys (no accidental null-outs)', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await updateMember('m-1', { name: 'Updated' });
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({ name: 'Updated' });
    expect(payload).not.toHaveProperty('phone');
    expect(payload).not.toHaveProperty('email');
    expect(payload).not.toHaveProperty('plan_id');
  });

  it('normalizes phone in patch', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await updateMember('m-1', { phone: '9820014523' });
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.phone).toBe('+919820014523');
  });

  it('rejects invalid phone in patch', async () => {
    const result = await updateMember('m-1', { phone: 'abc' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_phone');
  });

  it('allows explicit null email (clearing the field)', async () => {
    sb.setResolved({ data: memberRow, error: null });
    await updateMember('m-1', { email: null });
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toHaveProperty('email');
    expect(payload.email).toBe(null);
  });

  it('maps PGRST116 to not_found', async () => {
    sb.setResolved({
      data: null,
      error: { code: 'PGRST116', message: 'Results contain 0 rows' },
    });
    const result = await updateMember('m-1', { name: 'New' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps 23505 to phone_already_used (when changing phone to a taken one)', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23505', message: 'duplicate key value' },
    });
    const result = await updateMember('m-1', { phone: '9820014523' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('phone_already_used');
  });

  it('returns the updated row on success', async () => {
    sb.setResolved({ data: { ...memberRow, name: 'Updated' }, error: null });
    const result = await updateMember('m-1', { name: 'Updated' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.name).toBe('Updated');
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'm-1');
  });
});

// ─── deleteMember ──────────────────────────────────────────────────────────

describe('deleteMember', () => {
  it('rejects empty id', async () => {
    const result = await deleteMember('');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.delete).not.toHaveBeenCalled();
  });

  it('returns ok when row is deleted', async () => {
    sb.setResolved({ data: null, error: null, count: 1 });
    const result = await deleteMember('m-1');
    expect(result.ok).toBe(true);
    expect(sb.builder.delete).toHaveBeenCalledWith({ count: 'exact' });
    expect(sb.builder.eq).toHaveBeenCalledWith('id', 'm-1');
  });

  it('maps count=0 to not_found (covers wrong id or RLS hiding the row)', async () => {
    sb.setResolved({ data: null, error: null, count: 0 });
    const result = await deleteMember('m-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps supabase error', async () => {
    sb.setResolved({
      data: null,
      error: { code: '500', message: 'boom' },
      count: null,
    });
    const result = await deleteMember('m-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await deleteMember('m-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});
