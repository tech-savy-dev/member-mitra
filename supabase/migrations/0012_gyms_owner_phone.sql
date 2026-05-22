-- 0012_gyms_owner_phone.sql
-- Step 10.1.c.ii schema: add gyms.owner_phone for the Owner's Daily Summary cron.
-- See CLAUDE.md sec. 4 (Data Model), sec. 8 (Indian-first defaults / E.164),
-- and HANDOVER.md "Sub-step 10.1.c.ii".
--
-- Who reads this column:
--   * supabase/functions/send-daily-summary/index.ts (Step 10.1.c.iii, next)
--     resolves the owner's WhatsApp Recipient from this column once per gym
--     per run.
--   * src/lib/dailySummary/processDailySummary.ts (Step 10.1.c.i, shipped)
--     treats a null resolver result as a 'no_recipient' skip -- not a
--     failure -- so the cron is resilient to gyms whose onboarding has not
--     collected a phone yet.
--
-- Why NOT NULL with a placeholder default (vs. nullable):
--   1. Every other identifying gym column (name, owner_email) is NOT NULL.
--      Keeping owner_phone NOT NULL preserves that invariant so downstream
--      TypeScript readers do not have to narrow `string | null` everywhere
--      the gym row flows.
--   2. The placeholder '+910000000000' is recognised by the 10.1.c.iii
--      resolveOwnerRecipient and mapped to a null recipient, surfacing the
--      same 'no_recipient' skip path as a "real" missing phone. Onboarding
--      (step 13 in the Build Order) overwrites the placeholder with the
--      owner's E.164 number.
--   3. Backfill is trivial for the (currently zero) prod gyms and for any
--      staging seed data -- the default applies to every existing row at
--      ALTER time.
--
-- Why an E.164 CHECK (not a "+91 only" CHECK like members.phone in 0004):
--   Per CLAUDE.md sec. 8 the codebase is "India first but future-proof" --
--   the messaging adapter, currency, and date helpers are already shaped
--   for v2 multi-region. Locking gyms.owner_phone to +91 would force a
--   migration when the first non-IN tenant onboards. The regex matches
--   any country code and 7-15 total digits (the E.164 range).
--
-- Why no new index:
--   Every read path for owner_phone is keyed by gym_id (already covered by
--   the gyms primary-key btree). The daily-summary cron visits one gyms
--   row per gym per run via the resolver -- at v1 scale (hundreds of gyms)
--   a sequential lookup is faster than a partial index the planner would
--   likely skip.

alter table public.gyms
  add column owner_phone text not null
    default '+910000000000'
    check (owner_phone ~ '^\+[1-9]\d{6,14}$');

comment on column public.gyms.owner_phone is
  'E.164 WhatsApp number for the Owner''s Daily Summary cron (Step 10.1). Default ''+910000000000'' is a placeholder overwritten by onboarding (step 13). resolveOwnerRecipient in supabase/functions/send-daily-summary maps the placeholder back to null so the cron logs a ''no_recipient'' skip until a real phone is set.';
