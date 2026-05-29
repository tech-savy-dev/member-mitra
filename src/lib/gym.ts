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
import { safe, type CanonicalError } from './safeFetch';
import type { Gym } from '../types/models';

export type GymErrorCode =
  | 'missing_field'
  | 'invalid_phone'
  | 'invalid_name'
  | 'forbidden'
  | 'not_found'
  | 'network'
  | 'unknown';

// UI bound for gyms.name. The DB column is `text` (unlimited) with a
// non-empty CHECK only — we cap at the boundary so the wizard / settings
// don't accept absurd input. 80 chars comfortably fits any real gym
// name we've seen in the wild.
export const GYM_NAME_MAX_LENGTH = 80;

export type GymError = { code: GymErrorCode; message: string };

export type GymResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: GymError };

function err(code: GymErrorCode, message: string): GymError {
  return { code, message };
}

// Translate the shared safeFetch canonical code into a gym-flavored
// GymError. The check-violation case maps to invalid_phone because the
// only CHECK a typical updateOwnerPhone call can trip is the column regex
// on gyms.owner_phone (migration 0012).
function toGymError(c: CanonicalError): GymError {
  switch (c.code) {
    case 'check_violation':
      return err(
        'invalid_phone',
        'Phone must be a valid international number (e.g. +91 98765 43210).',
      );
    case 'forbidden':
      return err('forbidden', "You can't modify this gym.");
    case 'not_found':
      return err('not_found', 'Gym not found.');
    case 'network':
      return err('network', c.message);
    case 'unique_violation':
    case 'unknown':
      return err('unknown', 'Something went wrong. Please try again.');
  }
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

  const r = await safe<Gym>(() =>
    supabase
      .from('gyms')
      .update({ owner_phone: normalized })
      .eq('id', gymId)
      .select()
      .single(),
  );
  if (!r.ok) return { ok: false, error: toGymError(r.error) };
  if (!r.data) return { ok: false, error: err('not_found', 'Gym not found.') };
  return { ok: true, data: r.data };
}

// Updates the gym's display name (Step 13.4 — onboarding wizard step 1).
// Validates non-empty + max length at the boundary so the UI can show a
// friendly error before the round-trip. RLS scopes the update to the
// caller's gym; passing a foreign gymId returns 'forbidden'.
//
// The DB column is `text` with a non-empty CHECK only -- no uniqueness
// constraint and no max-length cap. We cap at GYM_NAME_MAX_LENGTH at the
// boundary; a check_violation reaching this point would mean a future DB
// constraint was added, so we surface it as invalid_name rather than the
// phone-flavored default from toGymError.
export async function updateGymName(
  gymId: string,
  rawName: string,
): Promise<GymResult<Gym>> {
  if (!gymId) return { ok: false, error: err('missing_field', 'Gym is required.') };
  if (!rawName || !rawName.trim()) {
    return { ok: false, error: err('missing_field', 'Gym name is required.') };
  }

  const trimmed = rawName.trim();
  if (trimmed.length > GYM_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: err(
        'invalid_name',
        `Gym name must be ${GYM_NAME_MAX_LENGTH} characters or fewer.`,
      ),
    };
  }

  const r = await safe<Gym>(() =>
    supabase
      .from('gyms')
      .update({ name: trimmed })
      .eq('id', gymId)
      .select()
      .single(),
  );
  if (!r.ok) {
    // Override check_violation → invalid_name; everything else routes
    // through the shared mapper.
    if (r.error.code === 'check_violation') {
      return { ok: false, error: err('invalid_name', 'Gym name is required.') };
    }
    return { ok: false, error: toGymError(r.error) };
  }
  if (!r.data) return { ok: false, error: err('not_found', 'Gym not found.') };
  return { ok: true, data: r.data };
}

// Marks the gym as having finished the first-run onboarding wizard (Step 13).
// Idempotent: the .is('onboarded_at', null) filter scopes the write to *first*
// completion -- a second call after the timestamp is set matches zero rows
// and falls through to a plain re-read, returning the existing row untouched.
// So the stored timestamp records when the wizard was finished, not the most
// recent visit.
//
// Routing implication: while onboarded_at IS NULL the app redirects to
// /onboarding via ProtectedRoute (sub-step 13.3). Once this helper sets the
// timestamp, the wizard is unreachable -- visiting /onboarding redirects to
// /dashboard. Setting it back to NULL is intentionally not exposed.
//
// Why the array-form .select() (no .single()) on the update:
//   .single() returns PGRST116 when 0 rows match. With the
//   .is('onboarded_at', null) filter that fires on every idempotent re-call,
//   which we want to handle as "ok, already done" -- not "not_found". The
//   array form returns an empty list instead, which is the disambiguation
//   signal for the fallback read.
//
// RLS:
//   A foreign gymId is silently denied by the USING policy on UPDATE
//   (0 rows affected, no error), so it falls through to the read. The read
//   is RLS-scoped too -- foreign gyms produce PGRST116 → not_found.
//   Explicit 42501 from a WITH CHECK violation still maps to 'forbidden'.
export async function markGymOnboarded(gymId: string): Promise<GymResult<Gym>> {
  if (!gymId) return { ok: false, error: err('missing_field', 'Gym is required.') };

  const update = await safe<Gym[]>(() =>
    supabase
      .from('gyms')
      .update({ onboarded_at: new Date().toISOString() })
      .eq('id', gymId)
      .is('onboarded_at', null)
      .select(),
  );

  if (!update.ok) return { ok: false, error: toGymError(update.error) };
  if (update.data && update.data.length > 0) {
    return { ok: true, data: update.data[0] };
  }

  // Zero rows updated -- either already onboarded (idempotent) or the gym
  // doesn't exist / isn't mine. Re-read to disambiguate.
  const read = await safe<Gym>(() =>
    supabase.from('gyms').select('*').eq('id', gymId).single(),
  );
  if (!read.ok) return { ok: false, error: toGymError(read.error) };
  if (!read.data) return { ok: false, error: err('not_found', 'Gym not found.') };
  return { ok: true, data: read.data };
}
