// Members CRUD. Mirrors src/lib/auth.ts: validate, call Supabase, map errors
// into a typed Result so callers never try/catch. RLS scopes all rows to the
// caller's gym; the lib stays "dumb CRUD" -- caller supplies gym_id on insert.

import { supabase } from './supabase';
import type { Member, MemberUpdate, MemberStatus } from '../types/models';
import { addDays } from '../utils/date';
import { chunk } from './reminders/chunk';
import type { NormalizedRow, RawImportRow, RejectedRow } from './import';

export type MembersErrorCode =
  | 'missing_field'
  | 'invalid_phone'
  | 'invalid_email'
  | 'invalid_status'
  | 'phone_already_used'
  | 'plan_not_found'
  | 'not_found'
  | 'forbidden'
  | 'network'
  | 'unknown';

export type MembersError = { code: MembersErrorCode; message: string };

export type MembersResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: MembersError };

export type CreateMemberInput = {
  gymId: string;
  name: string;
  phone: string;
  email?: string | null;
  joinedOn?: string;
  planId?: string | null;
  currentExpiryDate?: string | null;
  status?: MemberStatus;
};

export type UpdateMemberPatch = {
  name?: string;
  phone?: string;
  email?: string | null;
  joinedOn?: string;
  planId?: string | null;
  currentExpiryDate?: string | null;
  status?: MemberStatus;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_IN_RE = /^\+91[0-9]{10}$/;
const VALID_STATUSES: ReadonlyArray<MemberStatus> = ['active', 'expired', 'paused'];

function err(code: MembersErrorCode, message: string): MembersError {
  return { code, message };
}

// Lenient: strip spaces/dashes/parens/dots, then accept 10-digit, leading-0
// 11-digit, leading-91 12-digit, or already-normalized +91XXXXXXXXXX.
export function normalizePhone(raw: string): string | null {
  if (!raw) return null;
  const stripped = raw.replace(/[\s\-().]/g, '');
  if (E164_IN_RE.test(stripped)) return stripped;
  if (/^\+?91[0-9]{10}$/.test(stripped)) return `+${stripped.replace(/^\+/, '')}`;
  if (/^0[0-9]{10}$/.test(stripped)) return `+91${stripped.slice(1)}`;
  if (/^[0-9]{10}$/.test(stripped)) return `+91${stripped}`;
  return null;
}

function validateName(raw: string | undefined): MembersError | null {
  if (raw === undefined) return null;
  if (!raw.trim()) return err('missing_field', 'Name is required.');
  return null;
}

function validateEmail(raw: string | null | undefined): MembersError | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!EMAIL_RE.test(trimmed)) return err('invalid_email', 'Email looks invalid.');
  return null;
}

function validateStatus(raw: MemberStatus | undefined): MembersError | null {
  if (raw === undefined) return null;
  if (!VALID_STATUSES.includes(raw)) {
    return err('invalid_status', 'Status must be active, expired, or paused.');
  }
  return null;
}

function mapPostgresError(
  code: string | undefined,
  message: string | undefined,
): MembersError {
  const m = (message ?? '').toLowerCase();
  if (code === '23505' || m.includes('duplicate key')) {
    return err('phone_already_used', 'A member with this phone already exists.');
  }
  if (code === '42501' || m.includes('row-level security') || m.includes('violates row-level security')) {
    return err('forbidden', "You can't modify this member.");
  }
  if (code === 'PGRST116' || m.includes('results contain 0 rows')) {
    return err('not_found', 'Member not found.');
  }
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network')) {
    return err('network', 'Could not reach the server. Check your internet connection.');
  }
  return err('unknown', 'Something went wrong. Please try again.');
}

function mapCaught(caught: unknown): MembersError {
  const message = caught instanceof Error ? caught.message : undefined;
  return mapPostgresError(undefined, message);
}

export async function listMembers(): Promise<MembersResult<Member[]>> {
  try {
    const { data, error } = await supabase
      .from('members')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    return { ok: true, data: data ?? [] };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}

export async function createMember(
  input: CreateMemberInput,
): Promise<MembersResult<Member>> {
  if (!input.gymId) return { ok: false, error: err('missing_field', 'Gym is required.') };

  const nameErr = validateName(input.name);
  if (nameErr) return { ok: false, error: nameErr };
  if (input.name === undefined) {
    return { ok: false, error: err('missing_field', 'Name is required.') };
  }

  if (!input.phone) {
    return { ok: false, error: err('missing_field', 'Phone is required.') };
  }
  const phone = normalizePhone(input.phone);
  if (!phone) {
    return {
      ok: false,
      error: err('invalid_phone', 'Phone must be a 10-digit Indian number.'),
    };
  }

  const emailErr = validateEmail(input.email);
  if (emailErr) return { ok: false, error: emailErr };

  const statusErr = validateStatus(input.status);
  if (statusErr) return { ok: false, error: statusErr };

  const email = input.email ? input.email.trim() : null;

  try {
    const { data, error } = await supabase
      .from('members')
      .insert({
        gym_id: input.gymId,
        name: input.name.trim(),
        phone,
        email,
        joined_on: input.joinedOn,
        plan_id: input.planId ?? null,
        current_expiry_date: input.currentExpiryDate ?? null,
        status: input.status ?? 'active',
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

export async function updateMember(
  id: string,
  patch: UpdateMemberPatch,
): Promise<MembersResult<Member>> {
  if (!id) return { ok: false, error: err('missing_field', 'Member id is required.') };

  const nameErr = validateName(patch.name);
  if (nameErr) return { ok: false, error: nameErr };
  const emailErr = validateEmail(patch.email);
  if (emailErr) return { ok: false, error: emailErr };
  const statusErr = validateStatus(patch.status);
  if (statusErr) return { ok: false, error: statusErr };

  let normalizedPhone: string | undefined;
  if (patch.phone !== undefined) {
    const p = normalizePhone(patch.phone);
    if (!p) {
      return {
        ok: false,
        error: err('invalid_phone', 'Phone must be a 10-digit Indian number.'),
      };
    }
    normalizedPhone = p;
  }

  // Build the update payload from defined keys only, so we don't accidentally
  // null out columns the caller didn't touch.
  const row: MemberUpdate = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (normalizedPhone !== undefined) row.phone = normalizedPhone;
  if (patch.email !== undefined) row.email = patch.email ? patch.email.trim() : null;
  if (patch.joinedOn !== undefined) row.joined_on = patch.joinedOn;
  if (patch.planId !== undefined) row.plan_id = patch.planId;
  if (patch.currentExpiryDate !== undefined) row.current_expiry_date = patch.currentExpiryDate;
  if (patch.status !== undefined) row.status = patch.status;

  if (Object.keys(row).length === 0) {
    return { ok: false, error: err('missing_field', 'Nothing to update.') };
  }

  try {
    const { data, error } = await supabase
      .from('members')
      .update(row)
      .eq('id', id)
      .select()
      .single();

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (!data) return { ok: false, error: err('not_found', 'Member not found.') };
    return { ok: true, data };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}

// Assign a plan to a member and (re)compute current_expiry_date in a single
// update. Reads the member's joined_on and the plan's duration_days in
// parallel; expiry = joined_on + duration_days via addDays() so the math
// stays IST-correct and integer-clean.
//
// RLS on plans hides cross-gym rows; the SELECT returning 0 rows here is
// the lib-level companion to the enforce_member_plan_same_gym trigger from
// 0005_plans.sql -- both close the same hole at different layers. Maps the
// 0-row case to `plan_not_found` so the caller can distinguish "member
// missing" from "plan missing / not in your gym".
//
// Does NOT touch joined_on -- callers that want to change joined_on as part
// of plan assignment should use updateMember directly (e.g., MemberFormDialog
// computes the expiry inline and passes all three fields in one update).
// assignPlan is the convenience entry point for programmatic callers
// (bulk re-plan, future "extend membership" actions, cron jobs).
export async function assignPlan(
  memberId: string,
  planId: string,
): Promise<MembersResult<Member>> {
  if (!memberId) return { ok: false, error: err('missing_field', 'Member id is required.') };
  if (!planId) return { ok: false, error: err('missing_field', 'Plan id is required.') };

  try {
    const [memberResp, planResp] = await Promise.all([
      supabase.from('members').select('joined_on').eq('id', memberId).single(),
      supabase.from('plans').select('duration_days').eq('id', planId).single(),
    ]);

    if (memberResp.error) {
      const code = memberResp.error.code;
      const msg = (memberResp.error.message ?? '').toLowerCase();
      if (code === 'PGRST116' || msg.includes('results contain 0 rows')) {
        return { ok: false, error: err('not_found', 'Member not found.') };
      }
      return { ok: false, error: mapPostgresError(code, memberResp.error.message) };
    }
    if (!memberResp.data) {
      return { ok: false, error: err('not_found', 'Member not found.') };
    }

    if (planResp.error) {
      const code = planResp.error.code;
      const msg = (planResp.error.message ?? '').toLowerCase();
      if (code === 'PGRST116' || msg.includes('results contain 0 rows')) {
        return { ok: false, error: err('plan_not_found', 'Plan not found or not in your gym.') };
      }
      return { ok: false, error: mapPostgresError(code, planResp.error.message) };
    }
    if (!planResp.data) {
      return { ok: false, error: err('plan_not_found', 'Plan not found or not in your gym.') };
    }

    const joinedOn = (memberResp.data as { joined_on: string }).joined_on;
    const durationDays = (planResp.data as { duration_days: number }).duration_days;
    const newExpiry = addDays(joinedOn, durationDays);
    if (!newExpiry) {
      return { ok: false, error: err('unknown', "Couldn't compute the new expiry date.") };
    }

    const { data, error } = await supabase
      .from('members')
      .update({ plan_id: planId, current_expiry_date: newExpiry })
      .eq('id', memberId)
      .select()
      .single();

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (!data) return { ok: false, error: err('not_found', 'Member not found.') };
    return { ok: true, data };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}

// Clear a member's plan reference. Keeps current_expiry_date intact so the
// member retains their remaining time -- mirrors the ON DELETE SET NULL
// behavior on members.plan_id from 0005_plans.sql.
export async function unassignPlan(memberId: string): Promise<MembersResult<Member>> {
  if (!memberId) return { ok: false, error: err('missing_field', 'Member id is required.') };

  try {
    const { data, error } = await supabase
      .from('members')
      .update({ plan_id: null })
      .eq('id', memberId)
      .select()
      .single();

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (!data) return { ok: false, error: err('not_found', 'Member not found.') };
    return { ok: true, data };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}

// ─── bulkInsertMembers ─────────────────────────────────────────────────────

// Insert-stage view returned to the BulkImportDialog. Same shape as
// BulkImportSubmitResult (structurally compatible) but kept here so the lib
// doesn't reach up into a component file. The dialog merges this with its
// own validation rejects + parse errors before showing the operator.
export type BulkInsertMembersResult = {
  inserted: NormalizedRow[];
  rejected: RejectedRow[];
  batchesProcessed: number;
};

const DEFAULT_BULK_INSERT_BATCH_SIZE = 50;

// Bulk-insert pre-validated rows from the import dialog. Stamps gym_id per
// row inside the loop (the dialog hands gym-less NormalizedRow[] -- glue
// owns tenant scoping, not the validator). Per-row inserts inside each batch
// so a single 23505 / 42501 / network blip rejects only the offending row;
// the rest of the batch still lands. The 50-row batchSize matches
// reminders' DEFAULT_BATCH_SIZE for the same Supabase / wall-clock reasons.
//
// Errors are reported as RejectedRow entries with rowIndex = position in the
// input rows[] (0-based). The dialog merges with its own validation rejects
// and sorts; insert-stage indices won't align with source-file rowIndex but
// the operator still sees which inputs failed via `raw`.
export async function bulkInsertMembers(
  gymId: string,
  rows: readonly NormalizedRow[],
  batchSize: number = DEFAULT_BULK_INSERT_BATCH_SIZE,
): Promise<BulkInsertMembersResult> {
  if (!gymId) throw new Error('gymId is required.');

  if (rows.length === 0) {
    return { inserted: [], rejected: [], batchesProcessed: 0 };
  }

  const inserted: NormalizedRow[] = [];
  const rejected: RejectedRow[] = [];
  let batchesProcessed = 0;
  let cursor = 0;

  const batches = chunk(rows as NormalizedRow[], batchSize);
  for (const batch of batches) {
    for (const row of batch) {
      const outcome = await insertOneImportedMember(gymId, row);
      if (outcome.ok) {
        inserted.push(row);
      } else {
        rejected.push({
          rowIndex: cursor,
          raw: rowAsRaw(row),
          errors: [outcome.error],
        });
      }
      cursor += 1;
    }
    batchesProcessed += 1;
  }

  return { inserted, rejected, batchesProcessed };
}

async function insertOneImportedMember(
  gymId: string,
  row: NormalizedRow,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { error } = await supabase.from('members').insert({
      gym_id: gymId,
      name: row.name,
      phone: row.phone,
      email: row.email,
      plan_id: row.plan_id,
      current_expiry_date: row.current_expiry_date,
      status: 'active',
    });
    if (error) {
      return { ok: false, error: mapBulkInsertError(error.code, error.message) };
    }
    return { ok: true };
  } catch (caught) {
    const m = (caught instanceof Error ? caught.message : '').toLowerCase();
    if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network')) {
      return { ok: false, error: 'network: could not reach the server' };
    }
    return { ok: false, error: 'insert: unknown error' };
  }
}

function mapBulkInsertError(
  code: string | undefined,
  message: string | undefined,
): string {
  const m = (message ?? '').toLowerCase();
  if (code === '23505' || m.includes('duplicate key')) {
    return 'phone: already exists';
  }
  if (code === '42501' || m.includes('row-level security')) {
    return 'insert: row-level security blocked';
  }
  return `insert: ${message ?? 'unknown error'}`;
}

function rowAsRaw(row: NormalizedRow): RawImportRow {
  return {
    name: row.name,
    phone: row.phone,
    email: row.email ?? '',
    plan_id: row.plan_id ?? '',
    current_expiry_date: row.current_expiry_date ?? '',
  };
}

export async function deleteMember(id: string): Promise<MembersResult<null>> {
  if (!id) return { ok: false, error: err('missing_field', 'Member id is required.') };

  try {
    const { error, count } = await supabase
      .from('members')
      .delete({ count: 'exact' })
      .eq('id', id);

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (count === 0) return { ok: false, error: err('not_found', 'Member not found.') };
    return { ok: true, data: null };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}
