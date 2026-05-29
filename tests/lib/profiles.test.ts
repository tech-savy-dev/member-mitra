// Lib-level coverage for listTeam / updateTeamRole / removeTeammate.
// Uses the chainable Supabase mock pattern from
// tests/lib/plans.createStarterPlans.test.ts so the from(...)...eq()...
// chain stays callable in any order.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const sb = vi.hoisted(() => {
  type ChainResult = { data?: unknown; error?: unknown; count?: unknown };

  const builder: Record<string, unknown> = {};

  const setResolved = (value: ChainResult) => {
    (builder as { then: unknown }).then = (
      onFulfilled: (v: ChainResult) => unknown,
      onRejected?: (e: unknown) => unknown,
    ) => Promise.resolve(value).then(onFulfilled, onRejected);
    (builder as { single: ReturnType<typeof vi.fn> }).single =
      vi.fn().mockResolvedValue(value);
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
  return { from, builder, reset, setResolved };
});

// removeTeammate now routes through the remove-teammate Edge Function
// (so the platform can delete auth.users with the service-role key);
// mock supabase.functions.invoke alongside .from for the team tests.
const fnInvoke = vi.hoisted(() =>
  vi.fn<(name: string, opts?: unknown) => Promise<{ data: unknown; error: unknown }>>(),
);

vi.mock('../../src/lib/supabase', () => ({
  supabase: {
    from: sb.from,
    functions: { invoke: (name: string, opts?: unknown) => fnInvoke(name, opts) },
  },
}));

function fnError(status: number, body: unknown) {
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
  const err = new Error('fn_invoke_error');
  (err as { context?: Response }).context = response;
  return err;
}

import { listTeam, removeTeammate, updateTeamRole } from '../../src/lib/profiles';

beforeEach(() => {
  sb.reset();
  sb.from.mockClear();
  fnInvoke.mockReset();
});

describe('listTeam', () => {
  it('returns rows ordered by created_at', async () => {
    sb.setResolved({
      data: [
        { id: 'p-1', gym_id: 'g-1', role: 'owner', full_name: 'O', created_at: '2026-01-01' },
        { id: 'p-2', gym_id: 'g-1', role: 'staff', full_name: 'S', created_at: '2026-02-01' },
      ],
      error: null,
    });
    const r = await listTeam();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.length).toBe(2);
    expect(sb.from).toHaveBeenCalledWith('profiles');
  });

  it('returns empty array on null data', async () => {
    sb.setResolved({ data: null, error: null });
    const r = await listTeam();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual([]);
  });

  it('forbidden bucket maps to forbidden error', async () => {
    sb.setResolved({ data: null, error: { code: '42501', message: 'RLS' } });
    const r = await listTeam();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('forbidden');
  });
});

describe('updateTeamRole', () => {
  it('rejects missing id', async () => {
    const r = await updateTeamRole('', 'staff');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('missing_field');
  });

  it('rejects invalid role', async () => {
    // @ts-expect-error intentional: probing the runtime guard.
    const r = await updateTeamRole('p-1', 'admin');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_role');
  });

  it('happy path returns the updated row', async () => {
    sb.setResolved({
      data: { id: 'p-2', gym_id: 'g-1', role: 'manager', full_name: 'M', created_at: '' },
      error: null,
    });
    const r = await updateTeamRole('p-2', 'manager');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.role).toBe('manager');
  });

  it('surfaces last_owner from the trigger (check_violation with "last owner" message)', async () => {
    sb.setResolved({
      data: null,
      error: { code: '23514', message: 'cannot remove the last owner of gym XYZ' },
    });
    const r = await updateTeamRole('p-2', 'manager');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('last_owner');
      expect(r.error.message).toMatch(/at least one owner/i);
    }
  });

  it('not_found when update returns no row', async () => {
    sb.setResolved({ data: null, error: null });
    const r = await updateTeamRole('p-2', 'manager');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });
});

describe('removeTeammate', () => {
  it('rejects missing id without calling the edge function', async () => {
    const r = await removeTeammate('');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('missing_field');
    expect(fnInvoke).not.toHaveBeenCalled();
  });

  it('happy path: invokes remove-teammate and returns ok', async () => {
    fnInvoke.mockResolvedValue({
      data: { ok: true, removedId: 'p-2' },
      error: null,
    });
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(true);
    expect(fnInvoke).toHaveBeenCalledWith('remove-teammate', {
      body: { profileId: 'p-2' },
    });
  });

  it('not_found when the edge function returns 404', async () => {
    fnInvoke.mockResolvedValue({
      data: null,
      error: fnError(404, { error: 'not_found' }),
    });
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });

  it('forbidden when the edge function returns 403', async () => {
    fnInvoke.mockResolvedValue({
      data: null,
      error: fnError(403, { error: 'forbidden' }),
    });
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('forbidden');
  });

  it('surfaces last_owner from the trigger via the edge function', async () => {
    fnInvoke.mockResolvedValue({
      data: null,
      error: fnError(409, {
        error: 'last_owner',
        message: 'This gym needs at least one owner. Promote another teammate to owner first.',
      }),
    });
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('last_owner');
      expect(r.error.message).toMatch(/at least one owner/i);
    }
  });

  it('network bucket on transport failure (no response attached)', async () => {
    fnInvoke.mockResolvedValue({
      data: null,
      error: new Error('Network request failed'),
    });
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('thrown exception buckets to network', async () => {
    fnInvoke.mockRejectedValue(new Error('thrown'));
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('malformed success body buckets to unknown', async () => {
    fnInvoke.mockResolvedValue({ data: { ok: false }, error: null });
    const r = await removeTeammate('p-2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unknown');
  });
});
