// Row-level validation for the bulk-import pipeline. One pure function per
// row + a `validateRows` helper that also catches intra-file duplicates
// (which `validateRow` can't see because it's stateless).
//
// Mirrors `src/lib/members.ts` createMember error contract -- same EMAIL_RE,
// reuses normalizePhone -- so an imported row passes / fails for the same
// reasons a manually-typed one would. That symmetry is the point: a CSV
// shouldn't get rows through that the Add Member form would reject.

import { normalizePhone } from '../members.ts';
import type {
  NormalizedRow,
  RawImportRow,
  RejectedRow,
  ValidateContext,
} from './index.ts';

// Mirrors src/lib/members.ts. Kept literal here so this module stays
// dependency-free vs. members.ts's Supabase-touching exports.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ValidationResult =
  | { ok: true; row: NormalizedRow }
  | { ok: false; errors: string[] };

export type ValidatedEntry = {
  rowIndex: number;
  raw: RawImportRow;
  row: NormalizedRow;
};

export type ValidationOutcome = {
  valid: ValidatedEntry[];
  rejected: RejectedRow[];
};

// ─── parseImportDate ───────────────────────────────────────────────────────

// Accepts DD/MM/YYYY, D/M/YYYY, YYYY-MM-DD. Anything else returns null and
// the validator records `current_expiry_date: invalid format` so the user
// gets a precise hint. Calendar correctness is enforced via round-trip
// reconstruction -- 31/02/2026 fails because `new Date(2026, 1, 31)` rolls
// over to March 3 and the day-of-month check catches it.
export function parseImportDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD (already canonical -- still validate the calendar day).
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (iso) {
    const [, y, m, d] = iso;
    return canonicalYMD(+y, +m, +d);
  }

  // D/M/YYYY or DD/MM/YYYY. India / EU order; American MM/DD/YYYY is out of
  // scope for v1 since the template documents DD/MM/YYYY explicitly.
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (dmy) {
    const [, d, m, y] = dmy;
    return canonicalYMD(+y, +m, +d);
  }

  return null;
}

function canonicalYMD(y: number, m: number, d: number): string | null {
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}
function pad4(n: number): string {
  return n.toString().padStart(4, '0');
}

// ─── validateRow ───────────────────────────────────────────────────────────

export function validateRow(
  raw: RawImportRow,
  ctx: ValidateContext,
): ValidationResult {
  const errors: string[] = [];

  const name = stringValue(raw.name);
  if (!name) errors.push('name: required');

  const phoneRaw = stringValue(raw.phone);
  let phone: string | null = null;
  if (!phoneRaw) {
    errors.push('phone: required');
  } else {
    phone = normalizePhone(phoneRaw);
    if (!phone) {
      errors.push(`phone: not a valid ${ctx.countryCode} number`);
    } else if (ctx.existingPhones.has(phone)) {
      errors.push('phone: already exists in this gym');
    }
  }

  const emailRaw = stringValue(raw.email);
  let email: string | null = null;
  if (emailRaw) {
    if (!EMAIL_RE.test(emailRaw)) {
      errors.push('email: looks invalid');
    } else {
      email = emailRaw;
    }
  }

  const expiryRaw = stringValue(raw.current_expiry_date);
  let current_expiry_date: string | null = null;
  if (expiryRaw) {
    current_expiry_date = parseImportDate(expiryRaw);
    if (!current_expiry_date) {
      errors.push('current_expiry_date: must be DD/MM/YYYY or YYYY-MM-DD');
    }
  }

  const planRaw = stringValue(raw.plan_name);
  let plan_id: string | null = null;
  if (planRaw) {
    const matched = ctx.plansByName.get(planRaw.toLowerCase().trim());
    if (!matched) {
      errors.push(`plan_name: "${planRaw}" not found in this gym`);
    } else {
      plan_id = matched;
    }
  }

  if (errors.length > 0 || !name || !phone) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    row: { name, phone, email, current_expiry_date, plan_id },
  };
}

// ─── validateRows ──────────────────────────────────────────────────────────

// Runs validateRow over the whole parsed file AND catches the one thing
// validateRow can't: a phone that's valid+unique against the DB but appears
// twice in this same upload. First occurrence is accepted, second onward
// gets rejected with `phone: duplicate within file`. Matches Excel's own
// "remove duplicates" UX (keep first) and the cron's "first-write-wins"
// pattern from 6.2.
export function validateRows(
  rows: readonly RawImportRow[],
  ctx: ValidateContext,
): ValidationOutcome {
  const valid: ValidatedEntry[] = [];
  const rejected: RejectedRow[] = [];
  const seenPhones = new Set<string>();

  rows.forEach((raw, i) => {
    const rowIndex = i + 1;
    const result = validateRow(raw, ctx);
    if (!result.ok) {
      rejected.push({ rowIndex, raw, errors: result.errors });
      return;
    }
    if (seenPhones.has(result.row.phone)) {
      rejected.push({
        rowIndex,
        raw,
        errors: ['phone: duplicate within file'],
      });
      return;
    }
    seenPhones.add(result.row.phone);
    valid.push({ rowIndex, raw, row: result.row });
  });

  return { valid, rejected };
}

// ─── helpers ───────────────────────────────────────────────────────────────

function stringValue(v: string | number | undefined): string {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}
