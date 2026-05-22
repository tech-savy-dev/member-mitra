// Gym-row mutations. v1 only ships owner_phone editing (Step 12.1); other
// gym profile fields stay read-only until a later iteration. Mirrors
// src/lib/plans.ts / src/lib/members.ts: validate at the boundary, call
// Supabase, map errors into a typed Result so the UI never try/catches.
//
// E.164 normalisation is intentionally local to this file -- the +91-locked
// normalizer in src/lib/members.ts targets members.phone (whose CHECK is
// '^\+91[0-9]{10}$'), while gyms.owner_phone (migration 0012) accepts any
// country code per CLAUDE.md sec. 8 "India first, future-proof". One file,
// one CHECK regex, one normalizer.

import { supabase } from './supabase';
import type { Gym } from '../types/models';

export type GymErrorCode =
  | 'missing_field'
  | 'invalid_phone'
  | 'forbidden'
  | 'not_found'
  | 'network'
  | 'unknown';

export type GymError = { code: GymErrorCode; message: string };

export type GymResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: GymError };

function err(code: GymErrorCode, message: string): GymError {
  return { code, message };
}

// Mirror of the column CHECK regex in supabase/migrations/0012_gyms_owner_phone.sql.
// First digit after '+' must be 1-9 (country codes never start with 0); total
// 7-15 digits (E.164 range).
export const E164_RE = /^\+[1-9]\d{6,14}$/;

// India dial code -- v1 default. When we expand to other countries, plumb the
// gym's country code through here. Until then, lenient 10-digit input maps to
// +91XXXXXXXXXX.
const DEFAULT_DIAL_CODE = '+91';
const DEFAULT_DIAL_DIGITS = 10;

// Lenient: strip spaces/dashes/parens/dots, accept either already-E.164,
// "91XXXXXXXXXX" (raw), or a bare 10-digit local number. Returns null when
// the input cannot be coerced into a valid E.164 string.
//
// Why we don't reuse members.ts#normalizePhone: that helper hard-codes the
// '+91' dial code into the output (it's gated by the members.phone CHECK
// which is +91-only). The gyms.owner_phone CHECK is country-agnostic, so we
// must preserve a non-+91 input verbatim and only synthesise +91 for clearly
// India-shaped input (10 digits or 11 digits starting with 0).
export function normalizeE164(raw: string): string | null {
  if (!raw) return null;
  const stripped = raw.replace(/[\s\-().]/g, '');
  if (!stripped) return null;

  // Already-prefixed E.164: validate against the column regex and pass through.
  if (stripped.startsWith('+')) {
    return E164_RE.test(stripped) ? stripped : null;
  }

  // "91XXXXXXXXXX" — assume India and re-prefix with '+'.
  if (/^91\d{10}$/.test(stripped)) {
    const candidate = `+${stripped}`;
    return E164_RE.test(candidate) ? candidate : null;
  }

  // Leading-zero domestic format: "0XXXXXXXXXX" — strip the 0 and synthesise
  // the default dial code.
  if (/^0\d{10}$/.test(stripped)) {
    const candidate = `${DEFAULT_DIAL_CODE}${stripped.slice(1)}`;
    return E164_RE.test(candidate) ? candidate : null;
  }

  // Bare 10-digit local number: synthesise the default dial code.
  if (new RegExp(`^\\d{${DEFAULT_DIAL_DIGITS}}$`).test(stripped)) {
    const candidate = `${DEFAULT_DIAL_CODE}${stripped}`;
    return E164_RE.test(candidate) ? candidate : null;
  }

  return null;
}

function mapPostgresError(
  code: string | undefined,
  message: string | undefined,
): GymError {
  const m = (message ?? '').toLowerCase();
  // 23514 = check_violation. The owner_phone CHECK is the only one a
  // typical UI call can trip (the regex was already enforced client-side
  // by normalizeE164, but a multi-byte unicode digit could slip past).
  if (code === '23514' || m.includes('check constraint')) {
    return err('invalid_phone', 'Phone must be a valid international number (e.g. +91 98765 43210).');
  }
  if (code === '42501' || m.includes('row-level security')) {
    return err('forbidden', "You can't modify this gym.");
  }
  if (code === 'PGRST116' || m.includes('results contain 0 rows')) {
    return err('not_found', 'Gym not found.');
  }
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network')) {
    return err('network', 'Could not reach the server. Check your internet connection.');
  }
  return err('unknown', 'Something went wrong. Please try again.');
}

function mapCaught(caught: unknown): GymError {
  const message = caught instanceof Error ? caught.message : undefined;
  return mapPostgresError(undefined, message);
}

// Updates the owner's WhatsApp number for the Daily Summary cron (Step 10).
// Validates against the same regex as the column CHECK so the UI can show a
// friendly error before the round-trip. RLS scopes the update to the caller's
// gym; passing a foreign gymId returns 'forbidden'.
export async function updateOwnerPhone(
  gymId: string,
  rawPhone: string,
): Promise<GymResult<Gym>> {
  if (!gymId) return { ok: false, error: err('missing_field', 'Gym is required.') };
  if (!rawPhone || !rawPhone.trim()) {
    return { ok: false, error: err('missing_field', 'Phone is required.') };
  }

  const normalized = normalizeE164(rawPhone);
  if (!normalized) {
    return {
      ok: false,
      error: err(
        'invalid_phone',
        'Phone must be a valid international number (e.g. +91 98765 43210).',
      ),
    };
  }

  try {
    const { data, error } = await supabase
      .from('gyms')
      .update({ owner_phone: normalized })
      .eq('id', gymId)
      .select()
      .single();

    if (error) return { ok: false, error: mapPostgresError(error.code, error.message) };
    if (!data) return { ok: false, error: err('not_found', 'Gym not found.') };
    return { ok: true, data };
  } catch (caught) {
    return { ok: false, error: mapCaught(caught) };
  }
}
