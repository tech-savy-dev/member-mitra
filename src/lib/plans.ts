// Plans CRUD. Mirrors src/lib/members.ts: validate at the lib boundary, call
// Supabase, map errors to a typed Result so callers never try/catch. RLS
// scopes all rows to the caller's gym; the lib stays "dumb CRUD" -- caller
// supplies gym_id on insert.

import { supabase } from './supabase';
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
  priceInr: number;
};

export type UpdatePlanPatch = {
  name?: string;
  durationDays?: number;
  priceInr?: number;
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

// price_inr CHECK >= 0 in 0005_plans.sql. Free trials (0) allowed; negatives
// never make sense. Whole rupees only -- Razorpay charges in paise but the
// payment lib will multiply by 100, so storing fractional INR would invite
// rounding bugs.
function validatePrice(raw: number | undefined): PlansError | null {
  if (raw === undefined) return null;
  if (!Number.isInteger(raw) || raw < 0) {
    return err('invalid_price', 'Price must be a whole number of rupees (0 or more).');
  }
  return null;
}

function mapPostgresError(
  code: string | undefined,
  message: string | undefined,
): PlansError {
  const m = (message ?? '').toLowerCase();
  if (code === '23505' || m.includes('duplicate key')) {
    return err('name_already_used', 'A plan with this name already exists for your gym.');
  }
  if (code === '42501' || m.includes('row-level security') || m.includes('violates row-level security')) {
    return err('forbidden', "You can't modify this plan.");
  }
  if (code === 'PGRST116' || m.includes('results contain 0 rows')) {
    return err('not_found', 'Plan not found.');
  }
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network')) {
    return err('network', 'Could not reach the server. Check your internet connection.');
  }
  return err('unknown', 'Something went wrong. Please try again.');
}

function mapCaught(caught: unknown): PlansError {
  const message = caught instanceof Error ? caught.message : undefined;
  return mapPostgresError(undefined, message);
}

export async function listPlans(): Promise<PlansResult<Plan[]>> {
  try {
    const { data, error } = await supabase
      .from('plans')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    return { ok: true, data: data ?? [] };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}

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

  if (input.priceInr === undefined) {
    return { ok: false, error: err('missing_field', 'Price is required.') };
  }
  const priceErr = validatePrice(input.priceInr);
  if (priceErr) return { ok: false, error: priceErr };

  try {
    const { data, error } = await supabase
      .from('plans')
      .insert({
        gym_id: input.gymId,
        name: input.name.trim(),
        duration_days: input.durationDays,
        price_inr: input.priceInr,
      })
      .select()
      .single();

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (!data) return { ok: false, error: err('unknown', 'Insert returned no row.') };
    return { ok: true, data };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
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
  const priceErr = validatePrice(patch.priceInr);
  if (priceErr) return { ok: false, error: priceErr };

  // Defined keys only -- never null out columns the caller didn't touch.
  const row: PlanUpdate = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.durationDays !== undefined) row.duration_days = patch.durationDays;
  if (patch.priceInr !== undefined) row.price_inr = patch.priceInr;

  if (Object.keys(row).length === 0) {
    return { ok: false, error: err('missing_field', 'Nothing to update.') };
  }

  try {
    const { data, error } = await supabase
      .from('plans')
      .update(row)
      .eq('id', id)
      .select()
      .single();

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (!data) return { ok: false, error: err('not_found', 'Plan not found.') };
    return { ok: true, data };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}

export async function deletePlan(id: string): Promise<PlansResult<null>> {
  if (!id) return { ok: false, error: err('missing_field', 'Plan id is required.') };

  try {
    const { error, count } = await supabase
      .from('plans')
      .delete({ count: 'exact' })
      .eq('id', id);

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (count === 0) return { ok: false, error: err('not_found', 'Plan not found.') };
    return { ok: true, data: null };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}
