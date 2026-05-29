// Canonical wrapper around a supabase-js query promise (Step 12.3b).
//
// Before this file existed, every CRUD lib re-implemented the same try/catch +
// `if (code === '23505') ... else if (code === '42501') ...` ladder over and
// over (gym.ts, plans.ts, members.ts, paymentsList.ts, paymentsAggregates.ts,
// messageLogList.ts). Each per-lib `mapPostgresError` was a near-clone whose
// only real variance was the user-facing message string.
//
// Now: the postgres code / message inspection lives here once. Each lib still
// owns its domain error union (e.g. `phone_already_used` vs `name_already_used`
// both originate from 23505), but it translates from the canonical code below
// via a tiny `toXxxError(canonical)` switch -- not its own code-mapping ladder.
//
// What this consolidates:
//   1. Postgres error code → canonical bucket. Add a new code (e.g. PGRST301
//      for rate-limit) here, not in five files.
//   2. The try/catch + caught-error mapping. Network blips reach `network` no
//      matter which lib triggered the call -- no more lib that silently
//      treats `Failed to fetch` as an empty list.
//   3. The `Result<T>` discriminated union shape, exported here as
//      `SafeResult<T>` and aliased by each lib (e.g. `MembersResult<T>`).
//
// What this intentionally does NOT do:
//   - Translate canonical codes to lib-specific user messages. That's the
//     domain's job -- "A member with this phone already exists" vs "A plan
//     with this name already exists" are both 23505, both unique_violation,
//     but the right phrasing depends on the table the lib owns.
//   - Cover supabase auth API errors (signUp / signInWithPassword / signOut).
//     Those surface `AuthApiError` with no `.code` field -- error matching
//     is string-fragment based and lives in `src/lib/auth.ts` for now.
//   - Replace orchestrator try/catch (sendPaymentLink, recordCashPayment).
//     Those compose deps that throw, not supabase calls; this wrapper would
//     be a poor fit.

export type CanonicalErrorCode =
  | 'unique_violation' //  23505 — duplicate key
  | 'check_violation'  //  23514 — column / table CHECK
  | 'forbidden'        //  42501 — row-level security or insufficient privilege
  | 'not_found'        //  PGRST116 — "results contain 0 rows" on .single()
  | 'network'          //  Fetch / NetworkError from the browser side
  | 'unknown';         //  anything else; preserves the raw message for surfacing

export type CanonicalError = {
  code: CanonicalErrorCode;
  message: string;
};

export type SafeOk<T> = {
  ok: true;
  data: T | null;
  // .delete({ count: 'exact' }) returns a row count; libs use it to map
  // "delete returned 0" → not_found. null when the underlying query didn't
  // request a count or supabase-js didn't expose one.
  count: number | null;
};

export type SafeErr = {
  ok: false;
  error: CanonicalError;
};

export type SafeResult<T> = SafeOk<T> | SafeErr;

// Loose shape so we accept both PostgrestError and the bag-shaped error
// objects supabase auth returns. Only `code` + `message` are inspected here.
type SupabaseErrorLike = {
  code?: string | null;
  message?: string | null;
};

type SupabaseResponseLike<T> = {
  data: T | null;
  error: SupabaseErrorLike | null;
  count?: number | null;
};

// Inspect a supabase-shaped { code, message } pair. Same matching rules the
// per-lib `mapPostgresError` used to ship -- consolidated so adding a new code
// touches one file.
export function mapSupabaseError(
  code: string | null | undefined,
  message: string | null | undefined,
): CanonicalError {
  const raw = message ?? '';
  const m = raw.toLowerCase();

  if (code === '23505' || m.includes('duplicate key')) {
    return { code: 'unique_violation', message: raw || 'Duplicate entry.' };
  }
  if (code === '23514' || m.includes('check constraint')) {
    return { code: 'check_violation', message: raw || 'Check constraint failed.' };
  }
  if (
    code === '42501' ||
    m.includes('row-level security') ||
    m.includes('violates row-level security')
  ) {
    return { code: 'forbidden', message: raw || 'Access denied.' };
  }
  if (code === 'PGRST116' || m.includes('results contain 0 rows')) {
    return { code: 'not_found', message: raw || 'Not found.' };
  }
  if (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('network')
  ) {
    return {
      code: 'network',
      message: 'Could not reach the server. Check your internet connection.',
    };
  }
  return { code: 'unknown', message: raw || 'Something went wrong.' };
}

// Caught (thrown) error → canonical. Routes through mapSupabaseError so a
// fetch rejection with message "Failed to fetch" still lands on `network`.
export function mapCaughtError(caught: unknown): CanonicalError {
  const message = caught instanceof Error ? caught.message : undefined;
  return mapSupabaseError(undefined, message);
}

// Run a supabase-js query (any chain whose terminal awaits to
// { data, error[, count] }) and convert to a canonical SafeResult. The lib
// caller still narrows the result to its own domain error via a tiny switch.
//
// Takes a thunk (not a promise) so synchronous throws from chain methods are
// caught too. Production supabase-js never throws synchronously from a chain
// method -- it always returns a thenable -- but the thunk form keeps the
// try/catch boundary outside the chain construction, which preserves the
// pre-12.3b "outer try/catch wraps everything" guarantee at zero extra cost.
//
// Usage:
//   const r = await safe<Member[]>(() =>
//     supabase.from('members').select('*'),
//   );
//   if (!r.ok) return { ok: false, error: toMembersError(r.error) };
//   return { ok: true, data: r.data ?? [] };
export async function safe<T>(
  query: () => PromiseLike<SupabaseResponseLike<T>>,
): Promise<SafeResult<T>> {
  try {
    const response = await query();
    if (response.error) {
      return {
        ok: false,
        error: mapSupabaseError(response.error.code, response.error.message),
      };
    }
    return {
      ok: true,
      data: response.data ?? null,
      count: response.count ?? null,
    };
  } catch (caught) {
    return { ok: false, error: mapCaughtError(caught) };
  }
}
