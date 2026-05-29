// List read for `/payments`. Mirrors `listMembers`/`listPlans` shape:
// validate at the lib boundary (n/a — read-only, no input), call Supabase,
// map errors into a typed Result so the page never try/catches.
//
// Why a separate lib file (not extending src/lib/payments.ts):
//   src/lib/payments.ts is the "Send payment link" orchestrator -- a write
//   path with its own deps + Razorpay glue. This is the read path for the UI
//   list. Mixing the two would force every page importing it to drag in the
//   orchestrator's types. Per HANDOVER pattern #62 (driver/dispatcher files
//   live in a directory), the orchestrator is the file; the list reader is
//   its own module.
//
// Join: we project member.name and plan.name in one round-trip via the
// supabase-js relationship select. The page renders both alongside the raw
// payments row -- doing the join at the DB boundary keeps render-time free
// of N+1 lookups. Pattern #81 (relationship select for joined webhook
// lookups) reapplied here for a UI list.
//
// Sort: `created_at desc`. Most recent payment first matches operator
// expectation ("did the payment I just generated land?"). The dashboard tile
// can use the same query with a date filter later (step 9.4).

import { supabase } from './supabase';
import { safe, type CanonicalError } from './safeFetch';
import type { PaymentWithRefs } from '../types/models';

export type PaymentsListErrorCode = 'network' | 'forbidden' | 'unknown';

export type PaymentsListError = { code: PaymentsListErrorCode; message: string };

export type PaymentsListResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PaymentsListError };

function err(code: PaymentsListErrorCode, message: string): PaymentsListError {
  return { code, message };
}

// Read-only path: only forbidden / network / unknown surface to the UI. All
// other canonical codes from safeFetch fall through to unknown with the raw
// supabase message preserved (matches the pre-12.3b behavior).
function toPaymentsListError(c: CanonicalError): PaymentsListError {
  switch (c.code) {
    case 'forbidden':
      return err('forbidden', "You can't read payments for this gym.");
    case 'network':
      return err('network', c.message);
    case 'not_found':
    case 'unique_violation':
    case 'check_violation':
    case 'unknown':
      return err('unknown', c.message || 'Could not load payments.');
  }
}

export async function listPayments(): Promise<PaymentsListResult<PaymentWithRefs[]>> {
  // Relationship select: `members:member_id ( name )` and
  // `plans:plan_id ( name )`. plan_id is nullable (ON DELETE SET NULL
  // from migration 0009), so plans relationship may be null -- the
  // page renders "—" in that case.
  const r = await safe<unknown[]>(() =>
    supabase
      .from('payments')
      .select(
        `id, gym_id, member_id, plan_id, amount_paise, currency, status,
         method, provider, provider_link_id, provider_payment_id, short_url,
         reference_id, expires_at, paid_on, created_at, updated_at,
         members:member_id ( name ),
         plans:plan_id ( name )`,
      )
      .order('created_at', { ascending: false }),
  );
  if (!r.ok) return { ok: false, error: toPaymentsListError(r.error) };
  // supabase-js returns the nested relationship as `{ col: value } | null`
  // because we used a singular relationship name in the select. Cast to the
  // domain type via unknown to avoid the dual-shape supabase-js generic.
  return { ok: true, data: (r.data ?? []) as unknown as PaymentWithRefs[] };
}
