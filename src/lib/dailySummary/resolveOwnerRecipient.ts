// Owner-recipient resolution for the Owner's Daily Summary cron (Step 10.1.c.iii).
//
// `gyms.owner_phone` is NOT NULL with a placeholder default ('+910000000000')
// added in migration 0012_gyms_owner_phone.sql. The placeholder lets every
// downstream TypeScript reader treat the column as a plain `string` (no
// `string | null` narrowing) without inventing a fake phone for gyms whose
// onboarding (step 13) has not collected one yet.
//
// The cron treats those gyms as a 'no_recipient' SKIP -- not a failure -- so
// processDailySummary needs the resolver to surface them as `null`. That
// mapping happens HERE, at the resolver layer, NOT inside processDailySummary.
// Keeping the driver placeholder-agnostic means:
//   * The orchestrator test matrix has no knowledge of the magic string.
//   * A future column-default change (or a multi-tenant data import that
//     happens to hold a real number identical to the placeholder, which the
//     E.164 CHECK does not forbid) only touches this file.
//
// This module is pure TypeScript -- no Supabase, no Deno -- so vitest pins
// the behaviour and the Deno edge function imports the same helper. Same
// adapter boundary processReminders / processDailySummary already follow.

import type { Recipient } from '../messaging/index.ts';

// Documented in 0012_gyms_owner_phone.sql. Syntactically valid E.164 (passes
// the column CHECK) but unambiguously not a real number (no country starts
// with "+910" followed by 10 zeros). The cron treats this value as "owner
// has not been onboarded with a phone yet".
export const PLACEHOLDER_OWNER_PHONE = '+910000000000';

export type GymOwnerRow = {
  owner_phone: string;
  name: string;
};

// Maps a gyms row to a messaging Recipient, returning null when the row
// still carries the placeholder phone. Pure: no DB, no IO, no clock.
export function ownerRecipientFromGym(row: GymOwnerRow): Recipient | null {
  if (row.owner_phone === PLACEHOLDER_OWNER_PHONE) return null;
  return { phone: row.owner_phone, name: row.name };
}
