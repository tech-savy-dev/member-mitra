// Plans CRUD. Mirrors src/lib/members.ts: validate at the lib boundary, call
// Supabase, map errors to a typed Result so callers never try/catch. RLS
// scopes all rows to the caller's gym; the lib stays "dumb CRUD" -- caller
// supplies gym_id on insert.

import { supabase } from './supabase';
import { safe, type CanonicalError } from './safeFetch';
import type { Plan, PlanUpdate } from '../types/models';

export type PlansErrorCode =
  | 'missing_field'
  | 'invalid_duration'
  | 'invalid_price'
  | 'name_already_used'
  | 'not_found'
  | 'forbidden'
  | 'network'
  | 'unknown';

export type PlansError = { code: PlansErrorCode; message: string };

export type PlansResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PlansError };

export type CreatePlanInput = {
  gymId: string;
  name: string;
  durationDays: number;
  price: number;
};

export type UpdatePlanPatch = {
  name?: string;
  durationDays?: number;
  price?: number;
};

function err(code: PlansErrorCode, message: string): PlansError {
  return { code, message };
}

function validateName(raw: string | undefined): PlansError | null {
  if (raw === undefined) return null;
  if (!raw.trim()) return err('missing_field', 'Plan name is required.');
  return null;
}

// duration_days CHECK > 0 in 0005_plans.sql. Reject NaN, fractional, negative,
// zero. Lib raises a clean error before the round-trip.
function validateDuration(raw: number | undefined): PlansError | null {
  if (raw === undefined) return null;
  if (!Number.isInteger(raw) || raw <= 0) {
    return err('invalid_duration', 'Duration must be a whole number of days greater than 0.');
  }
  return null;
}

// plans.price CHECK >= 0 (renamed from price_inr in 0006_global_schema.sql).
// Free trials (0) allowed; negatives never make sense. Whole units of the
// gym's currency only -- Razorpay charges in paise (paid units * 100), so
// storing fractional values would invite rounding bugs.
function validatePrice(raw: number | undefined): PlansError | null {
  if (raw === undefined) return null;
  if (!Number.isInteger(raw) || raw < 0) {
    return err('invalid_price', 'Price must be a whole number (0 or more).');
  }
  return null;
}

// Translate the shared safeFetch canonical code into a PlansError. Unique
// violations on `plans` come from the (gym_id, name) constraint -- mapped to
// name_already_used. plans has no CHECK regex columns the UI can trip yet, so
// check_violation falls through to unknown.
function toPlansError(c: CanonicalError): PlansError {
  switch (c.code) {
    case 'unique_violation':
      return err('name_already_used', 'A plan with this name already exists for your gym.');
    case 'forbidden':
      return err('forbidden', "You can't modify this plan.");
    case 'not_found':
      return err('not_found', 'Plan not found.');
    case 'network':
      return err('network', c.message);
    case 'check_violation':
    case 'unknown':
      return err('unknown', 'Something went wrong. Please try again.');
  }
}

export async function listPlans(): Promise<PlansResult<Plan[]>> {
  const r = await safe<Plan[]>(() =>
    supabase.from('plans').select('*').order('created_at', { ascending: false }),
  );
  if (!r.ok) return { ok: false, error: toPlansError(r.error) };
  return { ok: true, data: r.data ?? [] };
}

// Curated set seeded by Step 13.6 of the onboarding wizard. Prices are
// placeholders sized for an Indian metro gym -- owners are expected to edit
// them from the Plans page after the first sign-in. Exported (rather than
// inlined) so the wizard, the lib helper, and the test fixture all reference
// the same source of truth.
export const STARTER_PLANS: ReadonlyArray<{
  name: string;
  durationDays: number;
  price: number;
}> = [
  { name: 'Monthly', durationDays: 30, price: 1500 },
  { name: 'Quarterly', durationDays: 90, price: 4000 },
  { name: 'Yearly', durationDays: 365, price: 14000 },
];

export async function createPlan(
  input: CreatePlanInput,
): Promise<PlansResult<Plan>> {
  if (!input.gymId) return { ok: false, error: err('missing_field', 'Gym is required.') };

  const nameErr = validateName(input.name);
  if (nameErr) return { ok: false, error: nameErr };
  if (input.name === undefined) {
    return { ok: false, error: err('missing_field', 'Plan name is required.') };
  }

  if (input.durationDays === undefined) {
    return { ok: false, error: err('missing_field', 'Duration is required.') };
  }
  const durationErr = validateDuration(input.durationDays);
  if (durationErr) return { ok: false, error: durationErr };

  if (input.price === undefined) {
    return { ok: false, error: err('missing_field', 'Price is required.') };
  }
  const priceErr = validatePrice(input.price);
  if (priceErr) return { ok: false, error: priceErr };

  const r = await safe<Plan>(() =>
    supabase
      .from('plans')
      .insert({
        gym_id: input.gymId,
        name: input.name.trim(),
        duration_days: input.durationDays,
        price: input.price,
      })
      .select()
      .single(),
  );
  if (!r.ok) return { ok: false, error: toPlansError(r.error) };
  if (!r.data) return { ok: false, error: err('unknown', 'Insert returned no row.') };
  return { ok: true, data: r.data };
}

// Batch-insert the curated STARTER_PLANS for a freshly onboarded gym. Single
// round-trip + transactional in Postgres -- a unique-violation on any row
// rolls the whole batch back, so the caller never has to clean up partial
// state. Validation lives at the boundary (gymId presence); the row values
// come from STARTER_PLANS so per-field validation is unnecessary here.
export async function createStarterPlans(
  gymId: string,
): Promise<PlansResult<Plan[]>> {
  if (!gymId) return { ok: false, error: err('missing_field', 'Gym is required.') };

  const rows = STARTER_PLANS.map((p) => ({
    gym_id: gymId,
    name: p.name,
    duration_days: p.durationDays,
    price: p.price,
  }));

  const r = await safe<Plan[]>(() =>
    supabase.from('plans').insert(rows).select(),
  );
  if (!r.ok) return { ok: false, error: toPlansError(r.error) };
  if (!r.data || r.data.length === 0) {
    return { ok: false, error: err('unknown', 'Insert returned no rows.') };
  }
  return { ok: true, data: r.data };
}

export async function updatePlan(
  id: string,
  patch: UpdatePlanPatch,
): Promise<PlansResult<Plan>> {
  if (!id) return { ok: false, error: err('missing_field', 'Plan id is required.') };

  const nameErr = validateName(patch.name);
  if (nameErr) return { ok: false, error: nameErr };
  const durationErr = validateDuration(patch.durationDays);
  if (durationErr) return { ok: false, error: durationErr };
  const priceErr = validatePrice(patch.price);
  if (priceErr) return { ok: false, error: priceErr };

  // Defined keys only -- never null out columns the caller didn't touch.
  const row: PlanUpdate = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.durationDays !== undefined) row.duration_days = patch.durationDays;
  if (patch.price !== undefined) row.price = patch.price;

  if (Object.keys(row).length === 0) {
    return { ok: false, error: err('missing_field', 'Nothing to update.') };
  }

  const r = await safe<Plan>(() =>
    supabase.from('plans').update(row).eq('id', id).select().single(),
  );
  if (!r.ok) return { ok: false, error: toPlansError(r.error) };
  if (!r.data) return { ok: false, error: err('not_found', 'Plan not found.') };
  return { ok: true, data: r.data };
}

export async function deletePlan(id: string): Promise<PlansResult<null>> {
  if (!id) return { ok: false, error: err('missing_field', 'Plan id is required.') };

  const r = await safe(() =>
    supabase.from('plans').delete({ count: 'exact' }).eq('id', id),
  );
  if (!r.ok) return { ok: false, error: toPlansError(r.error) };
  if (r.count === 0) return { ok: false, error: err('not_found', 'Plan not found.') };
  return { ok: true, data: null };
}
