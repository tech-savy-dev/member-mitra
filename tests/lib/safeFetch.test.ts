import { describe, expect, it } from 'vitest';

import {
  mapCaughtError,
  mapSupabaseError,
  safe,
  type CanonicalErrorCode,
} from '../../src/lib/safeFetch';

// ─── mapSupabaseError ──────────────────────────────────────────────────────

describe('mapSupabaseError — code-based matches', () => {
  it('maps 23505 → unique_violation', () => {
    const r = mapSupabaseError('23505', 'duplicate key value violates unique constraint');
    expect(r.code).toBe('unique_violation' satisfies CanonicalErrorCode);
    expect(r.message).toBe('duplicate key value violates unique constraint');
  });

  it('maps 23514 → check_violation', () => {
    const r = mapSupabaseError('23514', 'new row violates check constraint');
    expect(r.code).toBe('check_violation');
  });

  it('maps 42501 → forbidden', () => {
    const r = mapSupabaseError('42501', 'new row violates row-level security policy');
    expect(r.code).toBe('forbidden');
  });

  it('maps PGRST116 → not_found', () => {
    const r = mapSupabaseError('PGRST116', 'JSON object requested, multiple (or no) rows returned');
    expect(r.code).toBe('not_found');
  });

  it('falls back to unknown for an unmatched code', () => {
    const r = mapSupabaseError('99999', 'kaboom');
    expect(r.code).toBe('unknown');
    expect(r.message).toBe('kaboom');
  });
});

describe('mapSupabaseError — message-based fallback when code is missing', () => {
  it('matches "duplicate key" without a code', () => {
    expect(mapSupabaseError(undefined, 'duplicate key value').code).toBe('unique_violation');
  });

  it('matches "row-level security" without a code', () => {
    expect(mapSupabaseError(undefined, 'violates row-level security').code).toBe('forbidden');
  });

  it('matches "results contain 0 rows" without a code', () => {
    expect(mapSupabaseError(undefined, 'results contain 0 rows').code).toBe('not_found');
  });

  it('matches "check constraint" without a code', () => {
    expect(mapSupabaseError(undefined, 'violates check constraint').code).toBe('check_violation');
  });

  it('matches "Failed to fetch" → network with friendly message', () => {
    const r = mapSupabaseError(undefined, 'Failed to fetch');
    expect(r.code).toBe('network');
    expect(r.message).toContain('Could not reach the server');
  });

  it('matches "NetworkError" → network', () => {
    expect(mapSupabaseError(undefined, 'NetworkError when attempting to fetch').code).toBe('network');
  });
});

describe('mapSupabaseError — null / empty inputs', () => {
  it('returns unknown when both code and message are null/undefined', () => {
    expect(mapSupabaseError(null, null).code).toBe('unknown');
    expect(mapSupabaseError(undefined, undefined).code).toBe('unknown');
  });

  it('uses a default message when none is provided', () => {
    expect(mapSupabaseError(undefined, undefined).message).toBeTruthy();
  });
});

// ─── mapCaughtError ────────────────────────────────────────────────────────

describe('mapCaughtError', () => {
  it('routes a thrown Error("Failed to fetch") to network', () => {
    expect(mapCaughtError(new Error('Failed to fetch')).code).toBe('network');
  });

  it('routes a non-Error throw to unknown', () => {
    expect(mapCaughtError('boom').code).toBe('unknown');
    expect(mapCaughtError(null).code).toBe('unknown');
    expect(mapCaughtError(42).code).toBe('unknown');
  });
});

// ─── safe() ────────────────────────────────────────────────────────────────

describe('safe()', () => {
  it('returns ok with data when the promise resolves with no error', async () => {
    const r = await safe(() => Promise.resolve({ data: { id: 'm-1' }, error: null }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data).toEqual({ id: 'm-1' });
      expect(r.count).toBeNull();
    }
  });

  it('forwards count when the supabase response carries one', async () => {
    const r = await safe(() => Promise.resolve({ data: null, error: null, count: 3 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.count).toBe(3);
  });

  it('preserves count = 0 (delete returned no rows)', async () => {
    const r = await safe(() => Promise.resolve({ data: null, error: null, count: 0 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.count).toBe(0);
  });

  it('returns err with canonical mapping for a postgres-shaped error', async () => {
    const r = await safe(() =>
      Promise.resolve({
        data: null,
        error: { code: '23505', message: 'duplicate key' },
      }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unique_violation');
  });

  it('returns err with canonical mapping for a rejected promise', async () => {
    const r = await safe(() => Promise.reject(new Error('Failed to fetch')));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('catches a synchronous throw inside the thunk', async () => {
    const r = await safe<unknown>(() => {
      throw 'string, not an Error';
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unknown');
  });

  it('treats data === null + error === null as ok with data null (caller decides)', async () => {
    // safe() does not invent a not_found; libs that need that branch check
    // r.data themselves after the wrapper (mirrors the pre-12.3b behavior).
    const r = await safe(() => Promise.resolve({ data: null, error: null }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toBeNull();
  });
});
