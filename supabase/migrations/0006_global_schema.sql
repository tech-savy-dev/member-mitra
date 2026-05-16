-- 0006_global_schema.sql
-- Step 5.0: catch up the schema to the new Global Adapter / Localization rules
-- (CLAUDE.md sec. 4 + sec. 8). Two changes:
--
--   1. gyms gets country + currency columns. v1 defaults to IN / INR so existing
--      rows backfill cleanly; the columns exist so the formatCurrency helper
--      in src/utils/formatters.ts can switch on per-gym values once we expand
--      beyond India.
--   2. plans.price_inr renames to price. The price is whole units of the gym's
--      currency (driven by gyms.currency), not specifically rupees. Razorpay
--      still charges in paise (the payment lib in step 7 will multiply by 100).

alter table public.gyms
  add column country  text not null default 'IN'
    check (country ~ '^[A-Z]{2}$'),
  add column currency text not null default 'INR'
    check (currency ~ '^[A-Z]{3}$');

comment on column public.gyms.country is
  'ISO 3166-1 alpha-2 country code. Drives default phone country code via formatPhone.';
comment on column public.gyms.currency is
  'ISO 4217 currency code. Drives formatCurrency output for plans, payments, and receipts.';

alter table public.plans rename column price_inr to price;

-- The CHECK constraint already exists from 0005 -- it was attached to the
-- column by name, so the rename carries it over. Just refresh the comment so
-- it stops mentioning "INR rupees" specifically.
comment on column public.plans.price is
  'Whole units of the owning gym''s currency (gyms.currency). Free trials allowed (0); negatives rejected by CHECK.';
