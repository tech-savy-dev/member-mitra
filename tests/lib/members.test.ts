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
  assignPlan,
  bulkInsertMembers,
  createMember,
  deleteMember,
  listMembers,
  normalizePhone,
  unassignPlan,
  updateMember,
} from '../../src/lib/members';
import type { NormalizedRow } from '../../src/lib/import';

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

// ─── assignPlan ────────────────────────────────────────────────────────────

describe('assignPlan', () => {
  // assignPlan calls .single() three times in sequence: member fetch, plan
  // fetch (in parallel via Promise.all), then update. The shared mock
  // builder's single() supports mockResolvedValueOnce for per-call values;
  // Promise.all preserves array order regardless of resolve order.

  it('rejects empty memberId', async () => {
    const result = await assignPlan('', 'p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.update).not.toHaveBeenCalled();
  });

  it('rejects empty planId', async () => {
    const result = await assignPlan('m-1', '');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('computes joined_on + duration_days and writes plan_id + expiry', async () => {
    const single = sb.builder.single as ReturnType<typeof vi.fn>;
    single
      .mockResolvedValueOnce({ data: { joined_on: '2026-05-15' }, error: null })
      .mockResolvedValueOnce({ data: { duration_days: 30 }, error: null })
      .mockResolvedValueOnce({
        data: { ...memberRow, plan_id: 'p-1', current_expiry_date: '2026-06-14' },
        error: null,
      });

    const result = await assignPlan('m-1', 'p-1');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.plan_id).toBe('p-1');
      expect(result.data.current_expiry_date).toBe('2026-06-14');
    }
    // The update call should send exactly plan_id + current_expiry_date,
    // never joined_on (assignPlan must not stomp other columns).
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({ plan_id: 'p-1', current_expiry_date: '2026-06-14' });
  });

  it('crosses a month boundary correctly', async () => {
    const single = sb.builder.single as ReturnType<typeof vi.fn>;
    single
      .mockResolvedValueOnce({ data: { joined_on: '2026-05-20' }, error: null })
      .mockResolvedValueOnce({ data: { duration_days: 90 }, error: null })
      .mockResolvedValueOnce({
        data: { ...memberRow, plan_id: 'p-q', current_expiry_date: '2026-08-18' },
        error: null,
      });

    await assignPlan('m-1', 'p-q');
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.current_expiry_date).toBe('2026-08-18');
  });

  it('maps member 0-row to not_found (member missing)', async () => {
    const single = sb.builder.single as ReturnType<typeof vi.fn>;
    single
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'PGRST116', message: 'Results contain 0 rows' },
      })
      .mockResolvedValueOnce({ data: { duration_days: 30 }, error: null });

    const result = await assignPlan('m-missing', 'p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
    expect(sb.builder.update).not.toHaveBeenCalled();
  });

  it('maps plan 0-row to plan_not_found (covers cross-gym plan blocked by RLS)', async () => {
    const single = sb.builder.single as ReturnType<typeof vi.fn>;
    single
      .mockResolvedValueOnce({ data: { joined_on: '2026-05-15' }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'PGRST116', message: 'Results contain 0 rows' },
      });

    const result = await assignPlan('m-1', 'p-cross-gym');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('plan_not_found');
    expect(sb.builder.update).not.toHaveBeenCalled();
  });

  it('maps RLS denial on the final update to forbidden', async () => {
    const single = sb.builder.single as ReturnType<typeof vi.fn>;
    single
      .mockResolvedValueOnce({ data: { joined_on: '2026-05-15' }, error: null })
      .mockResolvedValueOnce({ data: { duration_days: 30 }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: '42501', message: 'new row violates row-level security policy' },
      });

    const result = await assignPlan('m-1', 'p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await assignPlan('m-1', 'p-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});

// ─── unassignPlan ──────────────────────────────────────────────────────────

describe('unassignPlan', () => {
  it('rejects empty id', async () => {
    const result = await unassignPlan('');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(sb.builder.update).not.toHaveBeenCalled();
  });

  it('sets plan_id to null and leaves current_expiry_date untouched', async () => {
    sb.setResolved({
      data: { ...memberRow, plan_id: null, current_expiry_date: '2026-06-15' },
      error: null,
    });
    const result = await unassignPlan('m-1');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.plan_id).toBe(null);
      // expiry should still be set on the returned row.
      expect(result.data.current_expiry_date).toBe('2026-06-15');
    }
    const payload = (sb.builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({ plan_id: null });
    expect(payload).not.toHaveProperty('current_expiry_date');
  });

  it('maps PGRST116 to not_found', async () => {
    sb.setResolved({
      data: null,
      error: { code: 'PGRST116', message: 'Results contain 0 rows' },
    });
    const result = await unassignPlan('m-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('maps fetch failure to network', async () => {
    sb.setRejected(new Error('Failed to fetch'));
    const result = await unassignPlan('m-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});

// ─── bulkInsertMembers ─────────────────────────────────────────────────────

// Per-row response queue. Each `supabase.from('members').insert({...})`
// call dequeues the next response. Awaiting the insert() result (no
// .select()/.single() chain) resolves to that {data?, error?} shape, which
// is exactly what bulkInsertMembers consumes.
function setupBulkResponses(
  responses: Array<{ data?: unknown; error?: { code?: string; message?: string } | null }>,
) {
  const insertCalls: Array<{ payload: unknown }> = [];
  let i = 0;
  sb.from.mockImplementation(() => {
    const r = responses[i] ?? { error: null };
    i += 1;
    const insert = vi.fn((payload: unknown) => {
      insertCalls.push({ payload });
      return {
        then: (
          onFulfilled: (v: typeof r) => unknown,
          onRejected?: (e: unknown) => unknown,
        ) => Promise.resolve(r).then(onFulfilled, onRejected),
      };
    });
    return { insert } as unknown as ReturnType<typeof sb.from>;
  });
  return { insertCalls };
}

function makeRow(overrides: Partial<NormalizedRow> = {}): NormalizedRow {
  return {
    name: 'Test Member',
    phone: '+919820014523',
    email: 'test@example.com',
    plan_id: null,
    current_expiry_date: '2026-06-15',
    ...overrides,
  };
}

describe('bulkInsertMembers', () => {
  it('throws when gymId is missing', async () => {
    await expect(bulkInsertMembers('', [makeRow()])).rejects.toThrow(/gymId/i);
    // Should never reach supabase
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('returns empty result for empty input (no network round-trips)', async () => {
    const result = await bulkInsertMembers('gym-1', []);
    expect(result).toEqual({ inserted: [], rejected: [], batchesProcessed: 0 });
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('inserts all rows in a single batch when count <= batchSize', async () => {
    const { insertCalls } = setupBulkResponses([
      { error: null },
      { error: null },
      { error: null },
    ]);
    const rows = [
      makeRow({ phone: '+919820000001' }),
      makeRow({ phone: '+919820000002' }),
      makeRow({ phone: '+919820000003' }),
    ];

    const result = await bulkInsertMembers('gym-1', rows);

    expect(result.inserted).toEqual(rows);
    expect(result.rejected).toEqual([]);
    expect(result.batchesProcessed).toBe(1);
    expect(insertCalls).toHaveLength(3);
  });

  it('honors a custom batchSize and reports batchesProcessed accordingly', async () => {
    setupBulkResponses(Array.from({ length: 5 }, () => ({ error: null })));
    const rows = Array.from({ length: 5 }, (_, i) =>
      makeRow({ phone: `+9198200000${(10 + i).toString().padStart(2, '0')}` }),
    );

    const result = await bulkInsertMembers('gym-1', rows, 2);

    expect(result.inserted).toHaveLength(5);
    // chunk(5, size=2) -> [[2], [2], [1]] = 3 batches
    expect(result.batchesProcessed).toBe(3);
    expect(result.rejected).toEqual([]);
  });

  it('processes multiple full batches when count > batchSize', async () => {
    setupBulkResponses(Array.from({ length: 4 }, () => ({ error: null })));
    const rows = Array.from({ length: 4 }, (_, i) =>
      makeRow({ phone: `+9198200000${(20 + i).toString().padStart(2, '0')}` }),
    );

    const result = await bulkInsertMembers('gym-1', rows, 2);

    expect(result.inserted).toHaveLength(4);
    expect(result.batchesProcessed).toBe(2);
  });

  it('maps 23505 unique-violation to "phone: already exists" with the offending row in raw', async () => {
    setupBulkResponses([
      { error: { code: '23505', message: 'duplicate key value violates unique constraint "members_phone_key"' } },
    ]);
    const row = makeRow({ phone: '+919820000099', name: 'Duplicate Diya' });

    const result = await bulkInsertMembers('gym-1', [row]);

    expect(result.inserted).toEqual([]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].rowIndex).toBe(0);
    expect(result.rejected[0].errors).toEqual(['phone: already exists']);
    // raw should reflect what we tried to insert so the operator can fix it
    expect(result.rejected[0].raw.name).toBe('Duplicate Diya');
    expect(result.rejected[0].raw.phone).toBe('+919820000099');
  });

  it('maps 42501 RLS denial to "insert: row-level security blocked"', async () => {
    setupBulkResponses([
      { error: { code: '42501', message: 'new row violates row-level security policy for table "members"' } },
    ]);

    const result = await bulkInsertMembers('gym-1', [makeRow()]);

    expect(result.inserted).toEqual([]);
    expect(result.rejected[0].errors).toEqual(['insert: row-level security blocked']);
  });

  it('reports mixed success and failure with rowIndex matching input position', async () => {
    setupBulkResponses([
      { error: null },
      { error: { code: '23505', message: 'duplicate key value' } },
      { error: null },
      { error: { code: '42501', message: 'row-level security' } },
    ]);
    const rows = [
      makeRow({ phone: '+919820000031', name: 'A' }),
      makeRow({ phone: '+919820000032', name: 'B' }),
      makeRow({ phone: '+919820000033', name: 'C' }),
      makeRow({ phone: '+919820000034', name: 'D' }),
    ];

    const result = await bulkInsertMembers('gym-1', rows);

    expect(result.inserted).toEqual([rows[0], rows[2]]);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected[0].rowIndex).toBe(1);
    expect(result.rejected[0].errors).toEqual(['phone: already exists']);
    expect(result.rejected[1].rowIndex).toBe(3);
    expect(result.rejected[1].errors).toEqual(['insert: row-level security blocked']);
    expect(result.batchesProcessed).toBe(1);
  });

  it('stamps gymId onto every insert payload', async () => {
    const { insertCalls } = setupBulkResponses([{ error: null }, { error: null }]);
    const rows = [
      makeRow({ phone: '+919820000041', name: 'Stamped 1' }),
      makeRow({ phone: '+919820000042', name: 'Stamped 2' }),
    ];

    await bulkInsertMembers('gym-XYZ', rows);

    expect(insertCalls).toHaveLength(2);
    const payload0 = insertCalls[0].payload as Record<string, unknown>;
    const payload1 = insertCalls[1].payload as Record<string, unknown>;
    expect(payload0.gym_id).toBe('gym-XYZ');
    expect(payload1.gym_id).toBe('gym-XYZ');
    // Default status stamped too
    expect(payload0.status).toBe('active');
    // NormalizedRow fields forwarded
    expect(payload0.name).toBe('Stamped 1');
    expect(payload0.phone).toBe('+919820000041');
    expect(payload0.current_expiry_date).toBe('2026-06-15');
  });
});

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
