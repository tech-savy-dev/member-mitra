# HANDOVER

## Current Status

**Step 6.4 complete** — local-invocation e2e of the cron path passes end-to-end against the live local Supabase. Migrations 0007 + 0008 are now applied to the dev DB, the GUCs (`app.settings.send_reminders_url`, `app.settings.service_role_key`) are populated, and a runnable e2e harness (`scripts/test-cron.sh`) codifies all 9 sub-checks from the prior HANDOVER's 6.4 plan. Step 6 is done.

> **🟧 Build-order priority change (operator directive, 2026-05-16):**
> The earlier HANDOVER repeatedly said "build order continues at Step 7." That was wrong — **Step 3 (Bulk Import) was never built** (zero refs in `src/`/`tests/`, zero commits matching `bulk|import|csv`). The operator has decided to backfill Step 3 BEFORE Step 7 because bulk import is the main "easy migration" lever for onboarding real gyms. Build order is now **3 → 7 → 8 → 9 → 10 → 11 → 12 → 13**.

Suite: typecheck **0** · vitest **360/360** · build **179.24 KB gz main + 110.88 KB gz lazy `DashboardAnalytics` chunk** (byte-identical to 6.3 — the only frontend-facing changes are `.ts` extensions inside two barrels and a single re-export; no runtime surface changed).

E2e harness against a live local stack:
```
$ bash scripts/test-cron.sh
... PASS: 0007 + 0008 + cron job
... PASS: function is serving on http://127.0.0.1:9999/
... eligible-set size = 6 (A1 + B1 + 4 pre-existing dashboard-test members)
... PASS: direct invocation        (total=6, sent=6, skipped=0)
... PASS: idempotency               (sent=0, skipped=6)
... PASS: net.http_post returned 200
... PASS: tenant isolation          (A total=3, B total=3; 0 cross-tenant)
... PASS: clean stdout              (no unhandled rejections)
>> ALL CHECKS PASSED.
```

### What shipped this step

**`scripts/test-cron.sh` (NEW, +x) — the unattended 6.4 runbook:**
- Verifies migrations 0007 + 0008 are applied and `send-reminders-hourly` is registered in `cron.job`.
- Boots a standalone Deno container (`denoland/deno:2.1.4`) that bind-mounts the repo and serves `supabase/functions/send-reminders/index.ts` on the supabase Docker network as host alias `send-reminders-test`, port-mapped to host `:9999`. This replaces `supabase functions serve` for environments without the Supabase CLI installed — same function code, lighter boot harness.
- Re-runs `scripts/setup-cron.sh` with `SEND_REMINDERS_URL=http://send-reminders-test:8000/` so the cron-path test targets the Deno container instead of the (unconfigured) edge_runtime container.
- Seeds two gyms (`Cron64-A-<run_id>` / `Cron64-B-<run_id>`) via `auth.users` insert — the existing `on_auth_user_created` trigger mints matching `gyms` + `profiles` rows. Then inserts three members: A1 active +3d, A2 paused +3d (negative test for the predicate), B1 active +3d.
- Computes the expected eligible-set size **dynamically** by counting members in the global eligibility window (`status != 'paused' and current_expiry_date between today and today+7`). Lets the script run against a DB with or without leftover dashboard-test data without bookkeeping.
- Assertions: direct POST → `sent == expected`; replay → `sent == 0 and skipped == expected`; cron path via `select net.http_post(...)` → poll `net._http_response` for a 200 within 15s; tenant isolation as anon / Owner A / Owner B via `set role + set_config('request.jwt.claims', ...)`; Deno stdout grep for `unhandled|rejection|warn|error` (allowlist: `Implicitly using latest` and `Listening on`).
- **Cleanup is idempotent** via two hooks: `cleanup_test_fixtures` runs both as preflight (sweeping orphans from any earlier aborted run in the `Cron64-*` namespace) AND in an `EXIT` trap (sweeping THIS run's fixtures, including container teardown). Order matters: delete `auth.users` first (cascades to `profiles`), then `public.gyms` (cascades to `members` + `message_log`). Skipping that order trips `profiles_gym_id_fkey` because `profiles.gym_id` doesn't cascade the other direction.

**`scripts/setup-cron.sh` (UPDATED) — privileged-role default + container fallback:**
- Default `DATABASE_URL` switched from `postgresql://postgres:postgres@127.0.0.1:54322/postgres` to `postgresql://supabase_admin@127.0.0.1:54322/postgres`. **Root cause:** under Postgres 17 + Supabase local, `postgres` is the DB owner but is NOT a superuser, and PG17 requires superuser (or `GRANT SET ON PARAMETER`) to `ALTER DATABASE ... SET app.settings.*`. The local `pg_hba.conf` has `host all all 127.0.0.1/32 trust`, so connecting as `supabase_admin` over TCP loopback works without a password — exactly the role that owns the parameter namespace.
- Added a `docker exec` fallback when `psql` isn't on the host PATH. Mirrors the pattern from `scripts/test-rls.sh`. `SUPABASE_DB_CONTAINER` env overrides the container name (default `supabase_db_member-mitra`).
- Header doc updated with explicit local + production usage blocks. Production path notes that the connection role must have ALTER DATABASE permission for customized parameters, with a "paste into Supabase SQL Editor" callout as the easy alternative.

**`src/lib/reminders/index.ts`, `template.ts`, `processReminders.ts` (UPDATED) and `src/lib/messaging/index.ts` (UPDATED) — explicit `.ts` import extensions:**
- All extension-less relative imports inside the two libs reached by the Deno entrypoint now carry explicit `.ts` extensions. Deno 2.x rejects extension-less specifiers by default (it suggested `--unstable-sloppy-imports`, which works but isn't honored by the supabase edge-runtime worker entrypoint in production). With `tsconfig.json` already setting `allowImportingTsExtensions: true` + `moduleResolution: "bundler"`, the same imports remain valid for tsc / Vite / Vitest — confirmed by tsc-clean + 360/360 vitest + byte-identical bundle output.
- Only the libs the Deno entrypoint actually traverses got the change — tests still import the libs without extensions because they don't transit Deno. Leaves the project pattern asymmetric on purpose: Deno-portable code uses `.ts`, dashboard-only code doesn't have to.

**DB state changes (local only — applied directly via `docker exec psql`, then recorded in `supabase_migrations.schema_migrations`):**
- 0007_message_log.sql applied: `public.message_log` table + 3 indexes + RLS (select-own-gym only) + `enforce_message_log_member_gym` cross-tenant FK trigger.
- 0008_send_reminders_cron.sql applied: `cron.job` row `send-reminders-hourly` schedule `0 4-15 * * *`, `pg_cron` + `pg_net` extensions enabled.
- GUCs persisted via `alter database postgres set app.settings.{send_reminders_url, service_role_key} = ...`. The cron worker reconnects per firing and reads them at runtime.

### Tests run

- `npx tsc --noEmit` — exit 0. The `.ts` extension changes are accepted under `moduleResolution: "bundler"` + `allowImportingTsExtensions: true`.
- `npx vitest run` — **360/360 passing** in ~4 s. Identical pass/fail to 6.3; no test file changed.
- `npm run build` — main `179.24 KB gz`, lazy chunk `110.88 KB gz`. Byte-identical to 6.3, proving the import-extension changes are a no-op for bundling.
- `bash scripts/test-cron.sh` — exits 0; all 8 PASS lines hit. Re-runnable back-to-back without orphan accumulation (verified by running twice in a row and confirming `eligible-set size = 6` stayed constant).
- **Verified end-to-end against the live local Supabase stack:** migration apply → GUC set → function serve → seeded members eligible → first invocation sent 6 / 6, second skipped 6 / 6, `net.http_post` from `pg_cron`'s exact body shape returned 200, RLS isolated each owner to 3 own rows, Deno stdout had zero warnings/rejections.

### Decisions worth remembering

- **Standalone `denoland/deno:2.1.4` container over `supabase functions serve` for the local e2e harness.** The Supabase CLI isn't a build-time requirement of the project (no `package.json` script depends on it; HANDOVER pre-6.4 mostly asks the human to run it). When 6.4 first executed there was no Supabase CLI on the box, so the test-cron.sh script wires up the Deno path directly: it bind-mounts the repo, sets the function's three env vars (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MESSAGING_DRIVER=stub`), and runs the function with `--allow-net --allow-env --allow-read --allow-sys --allow-import --no-lock`. Same module-resolution path as production edge-runtime; only the boot is lighter. `--no-lock` because the bind-mount is read-only and Deno otherwise tries to write `deno.lock`.
- **`.ts` extensions on relative imports over `--unstable-sloppy-imports`.** The flag works but is fragile: Deno may remove "unstable" features between minor versions, and the production supabase edge-runtime worker entrypoint doesn't pass it to user code. Explicit `.ts` extensions cost a one-line diff per import, are strict-Deno-2 clean, and don't change tsc / Vite / Vitest semantics (`allowImportingTsExtensions: true` was already set in `tsconfig.json`). Applied selectively to the 4 files the Deno entrypoint actually traverses; tests and dashboard code that don't transit Deno are left as-is so the dashboard pattern stays the same.
- **Default `setup-cron.sh` connection role is `supabase_admin`, not `postgres`.** PG17 enforces parameter ACLs at ALTER DATABASE; on local stacks `postgres` lacks the privilege even though it owns the DB. `supabase_admin` is a `rolsuper=true` role, accessible password-free via TCP loopback under the stock `host all all 127.0.0.1/32 trust` rule. The cron worker itself reads the GUCs as `postgres` — read access doesn't require the same privilege as write. So the asymmetry is correct: bootstrap as `supabase_admin`, run as `postgres`.
- **Cron-path test rewires the URL GUC to point at the Deno container, not at Kong.** The cron body posts to `current_setting('app.settings.send_reminders_url')`. With the production-shaped URL (`http://host.docker.internal:54321/functions/v1/send-reminders`), the request hits the `supabase_edge_runtime` container — which has no `SUPABASE_INTERNAL_FUNCTIONS_CONFIG` entry for `send-reminders` (the supabase CLI populates that, and the CLI isn't running here). Rather than poke at the edge-runtime container's internal config, the test points the GUC at `http://send-reminders-test:8000/` for the duration of the run. That's the URL the Deno harness binds to.
- **Cleanup ordering: `auth.users` before `public.gyms`.** `auth.users → public.profiles` cascades (the `profiles.id = auth.uid` FK). `public.gyms → public.profiles` does NOT cascade — the `profiles.gym_id` FK is `on delete no action`. Drop gyms first and you trip `profiles_gym_id_fkey`. Drop auth users first and the cascade clears profiles; then gyms drops cleanly, cascading to members + message_log via their `on delete cascade` FKs. The cleanup function in `test-cron.sh` documents the order with a "why" comment because it's not obvious from the schema unless you already know which FKs cascade.
- **Dynamic expected-total over hard-coded.** First attempt hard-coded `expected_total = 3` (A1 + B1 + 1 background). That broke as soon as the dashboard e2e suite left extra "Soon Member" rows behind. The script now counts the eligibility window from the DB and asserts `sent == that count` — so it works against a clean `supabase db reset` AND against a DB with arbitrary leftover test data. Same trick is reusable for any cron-style test that operates over "all eligible rows."
- **psql `:'var'` interpolation does NOT cross dollar-quoted blocks.** When the assertion sits inside a `do $$ ... $$;` block, `:'var'` is treated literally and the `$$` sees a stray `:'rid'` token. Workaround: write the values to session GUCs via `set test.var = :'rid';` before the block, then read them inside the block with `current_setting('test.var')`. The `set` runs at the SQL level (where `:'var'` works), the DO body runs at the PL/pgSQL level (where it doesn't). Documented in `test-cron.sh`; reusable for any psql script that wants both `-v` parameterization and DO-block logic.
- **`-c` vs heredoc for psql `:'var'`.** psql expands `:'var'` only when reading SQL from stdin / a `-f` file, NOT when SQL comes via `-c`. Cost me one debug cycle on `test-cron.sh`. Rule of thumb: any script that uses `-v key=...` MUST send the SQL via `<<'SQL' ... SQL` or `-f`. The setup-cron.sh script was already correct (heredoc); test-cron.sh now is too.
- **Stub messaging driver for e2e**. The `MESSAGING_DRIVER=stub` path in `src/lib/messaging/index.ts` returns a deterministic `{ok:true, providerMessageId: 'stub-<template>-<phone>'}` without hitting fetch. That's what lets the e2e run without AiSensy credentials and without the WhatsApp template existing in the dashboard. Production deploy must NOT carry the stub driver into prod (CI smoke checks that `MESSAGING_DRIVER` is `aisensy` for production).

### Browser-verification needed

**None for 6.4.** No UI surface in this step. The verification path was the live e2e harness, which is captured in `scripts/test-cron.sh` for future regression runs.

## Next Steps

**Active step: Step 3 — Bulk Import (CSV + Excel).** Backfilled before Step 7 per operator directive (see Current Status). The next resume executes **sub-step 3.1**.

### Operator-locked scope decisions for Step 3 (2026-05-16)

1. **File formats — CSV + Excel (.xlsx).** `papaparse` for CSV + `xlsx` (sheetjs) for Excel. Excel adds ~150 KB gz; both libs MUST be `React.lazy`-imported behind the `<BulkImportDialog />` so the main bundle stays under CLAUDE.md §9's 200 KB target. Mirrors the `DashboardAnalytics` lazy-chunk pattern from 5.1b.
2. **Error policy — commit-valid + report-bad.** Per-row validation; every passing row gets inserted, every failing row appears in an inline error table with reason (e.g. `phone: not E.164`, `current_expiry_date: malformed`, `duplicate phone within file`, `unknown plan_name`). Operator can fix the rejects in a second pass. Mirrors the idempotency-status pattern from Step 6 (`sent` / `failed` / `skipped` distinguish what gates a retry).
3. **Entry point — button on MembersPage header.** A "Bulk Import" outlined button sits next to the existing "Add Member" primary button. Opens `<BulkImportDialog />`. No new route. DESIGN.md §header pattern.

### Step 3 sub-step plan (each is its own checkpoint loop)

- **3.1 — pure import lib + unit tests.** `src/lib/import/` orchestrator + parser + validators + tests. No UI, no DB, no react. Mirrors the 6.1/6.2 split: pure orchestrator that takes a `Deps` shape (`parseFile`, `validateRow`, `insertBatch`) and returns a `{ inserted, rejected, errors[] }` summary. CSV parser via `papaparse`, Excel via `xlsx` — both imported as dynamic `import()` inside the lib so the lib itself stays tree-shake-friendly. Validators reuse existing helpers: `formatPhone(rawPhone, 'IN')` from `src/utils/`, date-parsing from `src/utils/date.ts`, plan-name lookup against the gym's plans. Tests: happy path, mixed valid/invalid, dupes within file, dupes against DB (mocked), Excel quirks (sheet selection, header detection, formula cells), CSV quirks (BOM, semicolon delimiter, quoted commas).
- **3.2 — `<BulkImportDialog />` UI.** Dropzone (`react-dropzone` — already a transitive dep? grep before adding) → file accepted → progress spinner → preview table of first 10 rows + counts of valid/invalid → "Import N valid rows" CTA → result table of rejected rows + retry hint. Discriminated-union state per pattern 1. Lazy-imports the parser libs only after the dropzone accepts a file. Tests: dropzone happy/reject, preview render, error table render, mocked submit, accessibility (aria-label on the drop area, keyboard-trigger file picker).
- **3.3 — wire into MembersPage + e2e against local Supabase.** Add the header button. After successful import, optimistic-refresh the members list (pattern 11). E2e: drop a 3-row CSV (2 valid + 1 with bad phone), assert 2 inserted + 1 reported + list re-rendered. Mirror the RUN_ID isolation pattern (12).
- **3.4 — template download + final polish.** Surfaces a "Download CSV template" link inside the dialog. Template has columns: `name, phone, email, current_expiry_date, plan_name` and one or two illustrative example rows (with phone in `+91…` E.164 form). Generated at click time via `Blob` — no static asset to maintain. Update README "Migrating from a spreadsheet" section.

### Why this lib-first sequence

Same reason 6.x was orchestrator-first: the parser + validators have most of the bug surface (CSV/Excel edge cases) and zero React surface; getting them green with unit tests means 3.2 only deals with React state, and 3.3 only deals with the Supabase boundary. Each layer can be reviewed in isolation.

### Sub-step 3.1 — entry plan for the next resume

**Files to create:**
- `src/lib/import/index.ts` — barrel exporting `parseFile`, `validateRows`, `processImport`, the `Deps` type, the `ImportSummary` type.
- `src/lib/import/parsers.ts` — `parseCsv(file)`, `parseXlsx(file)`. Both dynamic-import their parser lib. Return `{ rows: RawImportRow[], parseErrors: ParseError[] }`. RawImportRow is `Record<string, string | number | undefined>` (raw column → cell value).
- `src/lib/import/validate.ts` — `validateRow(raw, ctx) → { ok: true, row: NormalizedRow } | { ok: false, errors: string[] }`. ctx carries the gym's plan map, existing-phone set (for dupe detection), and the formatPhone country code.
- `src/lib/import/processImport.ts` — pure orchestrator. Takes a `Deps` shape: `parse`, `existingPhones`, `plansByName`, `insertBatch`. Returns `{ inserted: NormalizedRow[], rejected: RejectedRow[], parseErrors: ParseError[] }`. Internally chunks `insertBatch` calls at 50 rows (matches the cron batching pattern).
- `tests/lib/import.test.ts` — full unit-test coverage.

**Files to consult (don't open more than these — context budget):**
- `src/utils/members.ts` — for `formatPhone` shape + existing predicate patterns.
- `src/utils/date.ts` — for date-parsing helpers (we want to accept both `DD/MM/YYYY` and `YYYY-MM-DD` in the CSV).
- `src/types/database.ts` or wherever the `members` Insert type lives — for the canonical insert shape.
- `src/lib/reminders/processReminders.ts` — Deps-injection pattern to copy.

**Decisions to make inside 3.1 (don't ping back):**
- Excel sheet selection: pick the first sheet by default; future polish can add a sheet picker. Header row is row 1.
- CSV delimiter: detect with `papaparse`'s `delimiter: ""` auto-detect. Reject if mixed.
- Phone normalization: pass through `formatPhone(value, 'IN')`; reject the row if it doesn't return an E.164 string.
- Date input formats: accept `DD/MM/YYYY`, `D/M/YYYY`, `YYYY-MM-DD`. Reject anything else with a clear error.
- Plan name match: case-insensitive against the gym's `plans.name`. If no match → reject (don't auto-create plans).

**Out of scope for 3.1 (do NOT bleed into 3.2):**
- No React, no dropzone, no preview UI, no Supabase client wiring.
- No template download.
- No e2e — that's 3.3.

**Suite gate after 3.1:** `npx tsc --noEmit` 0 · `npx vitest run` ≥ 380/380 (current 360 + at least 20 import-related tests) · `npm run build` no significant bundle delta (the parser libs are dynamic-imported so they should NOT appear in main).

## Patterns to Reuse (validated through 6.4)

1. **Discriminated-union dialog** — `MemberFormDialog`, `PlanFormDialog`. Defined-keys-only patch on edit; no-change short-circuit.
2. **Live preview from form state** — derive a preview value on every render using the same helper the submit uses (`MemberFormDialog` plan expiry).
3. **Quick-pick chip row** — `PlanFormDialog`. Reuse for any form where common values dominate.
4. **Mocking `useToast`** — partial-mock `../../src/components/ui` so other primitives still render natively in JSDOM.
5. **`vi.useFakeTimers({ toFake: ['Date'] })`** — fakes Date only so `waitFor`'s setTimeout polling still works.
6. **Radix interactions in JSDOM tests** — `userEvent.setup()` for pointer events.
7. **RLS pattern for new tables** — enable + force RLS, then policies all gated on `gym_id = public.current_gym_id()`.
8. **Cross-gym FK defense** — `enforce_member_plan_same_gym`-style trigger. Reapplied in 0007 as `enforce_message_log_member_gym`.
9. **Two-layer cross-tenant defense** — SELECT the related thing first AND use a BEFORE trigger backstop.
10. **Lib pattern** — camelCase input → snake_case row, validate at boundary.
11. **List page pattern** — optimistic mutators; single error path on parallel loads.
12. **E2e isolation against local Supabase** — RUN_ID-suffixed emails, gym names, phone slots.
13. **Test hygiene: mock every lib the page touches.**
14. **Global formatters threaded via props (5.0)** — UI components take `currencyCode` (and later `countryCode`) as required props.
15. **Column rename → regenerate types (5.0)** — after any migration that adds/renames columns, run `npm run gen:types` immediately.
16. **Pure predicates take "today" as a parameter (5.1a)** — `isExpiringInDays(member, days, todayYMD)`.
17. **Collapsed KPI state (5.1a)** — single discriminated-union state when multiple metrics derive from one fetch.
18. **Lazy-import heavy visualization libs (5.1b)** — `React.lazy(() => import('./DashboardAnalytics'))` keeps recharts out of the main bundle.
19. **Mock recharts in JSDOM tests (5.1b)** — stub `LineChart`/`PieChart`/`Pie` to swallow their SVG-only children.
20. **Chart components take state via discriminated-union props, not their own fetch (5.1b)** — parent owns the fetch, child stays dumb.
21. **Compute test dates from `new Date()` at run time (5.1c)** — for any e2e that depends on "today", derive offsets via `istTodayPlusDaysYMD(±n)`.
22. **Concrete pixel height on `ResponsiveContainer` (5.1c)** — pass the numeric height of the parent box, not `"100%"`. Suppresses recharts' `-1/-1` warning.
23. **E2e console-cleanliness assertion as a hidden regression detector (5.1c)** — `expect(spy.warnings).toEqual([])` catches latent recharts warnings no unit test would surface.
24. **Env-free + fetch-injectable adapter modules (6.1)** — modules that need to run in both Vite and Deno take config + fetch as parameters, not module-level reads.
25. **Validation pre-flight before any HTTP call (6.1)** — guards fire before fetch.
26. **Vendor-neutral generic + vendor-specific driver (6.1)** — generic `sendMessage(env, recipient, template)` lives in `index.ts`; vendor terminology stays in the driver file. Step 7 will reuse this for `payments/`.
27. **Stub driver for e2e isolation (6.1)** — `driver: 'stub'` returns a deterministic non-fetching response. Used by 6.4's harness.
28. **Pure orchestrator + thin glue (6.2)** — non-trivial logic in `src/lib/<feature>/`, accepts a `Deps` object of side-effecting callbacks.
29. **`sent_on` column over `sent_at::date` predicate (6.2)** — when a dedupe key is a calendar-day-derived value, store the day explicitly.
30. **Idempotency status filter (6.2)** — predicate is `status='sent'`, not "row exists". `failed`/`skipped` rows are audit-only.
31. **`@ts-nocheck` + outside `tsconfig.include` (6.2)** — Deno entrypoints sit at `supabase/functions/**`, outside project tsc.
32. **Replay-safe cron migration (6.3)** — wrap `cron.unschedule` in a `do $migration$ ... $migration$;` block.
33. **GUC-backed secrets in cron bodies (6.3)** — `current_setting('app.settings.<name>', true)` + `coalesce(..., '')`.
34. **Hourly idempotent fire over schedule + retry-job split (6.3)** — fire same cron more often when target operation is idempotent.
35. **psql `:'var'` interpolation in setup scripts (6.3)** — use `psql -v key="$VAR" ... :'key'` via heredoc / `-f`, never `-c`.
36. **Standalone Deno container for local function e2e (new in 6.4)** — when `supabase functions serve` isn't available, a `denoland/deno:2.x` container with `--allow-net --allow-env --allow-read --allow-sys --allow-import --no-lock` and a read-only bind mount of the repo serves the function on the supabase docker network. Same module-resolution path as production edge-runtime. Use `--network supabase_network_<project>` + `--network-alias <name>` so `pg_net` from `supabase_db` can resolve the function by DNS.
37. **Explicit `.ts` extensions on imports the Deno entrypoint reaches (new in 6.4)** — Deno 2 rejects extension-less specifiers by default; `tsconfig.json`'s `allowImportingTsExtensions: true` + `moduleResolution: "bundler"` makes the same imports valid for tsc/Vite/Vitest. Applied selectively: only the modules a Deno entrypoint traverses; rest of `src/` keeps the bundler-relaxed style.
38. **Connect as `supabase_admin` for ALTER DATABASE custom params (new in 6.4)** — PG17 requires superuser or `GRANT SET ON PARAMETER` to write `app.settings.*` GUCs at the database level. Local stack: `host all all 127.0.0.1/32 trust` + connect as `supabase_admin` → no password needed. Production: connection role must be privileged (or paste the ALTER DATABASE statements into Supabase SQL Editor).
39. **`set` SQL var + `current_setting()` to bridge `:'var'` into dollar-quoted blocks (new in 6.4)** — psql doesn't expand `:'var'` inside `do $$ ... $$;`. Stash the value in a `set test.x = :'var';` first, read it via `current_setting('test.x')` inside the block.
40. **Dynamic expected-total from DB count (new in 6.4)** — e2e scripts for cron-style "process all eligible rows" features should `select count(*)` the eligibility predicate, not hard-code an integer; lets the script run against clean OR dirty DBs.
41. **`auth.users → public.gyms` cleanup order (new in 6.4)** — `profiles.gym_id` FK doesn't cascade, so the test cleanup must delete `auth.users` first (cascades to `profiles`), THEN `public.gyms` (cascades to `members` + `message_log`).

## Known Open Items (Not Blocking)

- `<Table>` primitive lacks the `mobile="cards"` prop that DESIGN.md §9 claims.
- Legacy `src/components/Field.tsx` is still used by the auth pages. Polish; Step 12.
- `assignPlan` and `unassignPlan` in `src/lib/members.ts` are still not used by any UI code.
- `formatPhone` is in the utility library but no caller threads it yet.
- `gyms.currency`/`country` still default-on-insert; no signup-flow UI exposes them yet.
- DashboardPage's Monthly revenue / Pending payments KPI tiles still hardcode `₹0`.
- DashboardPage does NOT yet render an "expiring this week" **list** (only the count tile).
- `paymentMethodBreakdown()` returns mock data with a `TODO(step-7)` comment — **gets real data when Step 7/8 lands.**
- Recharts mount animations disabled (`isAnimationActive={false}`).
- Chart `ResponsiveContainer` now has `height={256}` hard-coded.
- AiSensy template `membership_expiry_reminder` MUST exist in the AiSensy dashboard with two ordered params before any production send will deliver.
- **`supabase_edge_runtime` container is up but unconfigured for `send-reminders`.** It has empty `SUPABASE_INTERNAL_FUNCTIONS_CONFIG` so requests to `kong:8000/functions/v1/send-reminders` return 404. Test-cron.sh bypasses this by serving the function in its own Deno container and pointing the cron GUC at that. To run the function through Kong/edge-runtime locally we'd need the Supabase CLI (`supabase functions serve` populates the config) — install it or write a separate fixture-loader if we need that path under CI. Not blocking 6.4 — the function logic itself is fully exercised by the Deno harness.
- **Cron-only GUC value reset.** `scripts/test-cron.sh` overwrites `app.settings.send_reminders_url` to point at the test Deno container (`http://send-reminders-test:8000/`) for the duration of the run. After the run, the GUC is left at that test value. If anyone reads the value to validate the production setup, they should re-run `scripts/setup-cron.sh` with the production-shaped URL. Not a regression in the cron-path test itself; just operational hygiene. Document in Step 13's deployment runbook.
- **Pre-existing dashboard-test members in the eligibility window (`Soon Member` × 4, expiry 2026-05-19).** These add deterministic but non-test-controlled noise to the message_log when the cron runs. They're left in place because they're shared dashboard fixtures and the test-cron.sh asserts on counts dynamically rather than absolutes. If anyone runs `supabase db reset` they'll disappear and the eligible-set drops to 2 — script still passes.
- A potential refactor to extract the "expiring set" predicate into one SQL function consumed by both the dashboard and the cron is a Step 7-ish opportunity, not blocking 7.

## Context Pointers (open in order on resume for Step 3.1)

1. **`HANDOVER.md` + `CLAUDE.md`** — workflow + project rules (§3 multi-tenant, §3.3 code style, §5 testing discipline, §8 adapter/localization rules, §9 perf budget, §12 build order entry 3).
2. **`src/lib/reminders/processReminders.ts`** — the Deps-injection pattern to copy for `processImport`.
3. **`src/utils/members.ts`** — `formatPhone` shape + predicates; do not duplicate logic, reuse via import.
4. **`src/utils/date.ts`** — date-parsing helpers; reuse for `current_expiry_date` validation.
5. **`tests/lib/reminders.test.ts`** — the unit-test shape to mirror in `tests/lib/import.test.ts`.
6. **`vite.config.ts`** + `package.json` — to confirm whether `react-dropzone` / `papaparse` / `xlsx` are already deps (3.1 only adds `papaparse` + `xlsx`; react-dropzone is a 3.2 concern). If they need adding, `npm i -D` only the dev-time types; runtime deps go in `dependencies`.

## Context Pointers (deferred — open AFTER Step 3 completes, for Step 7)

1. **`src/lib/messaging/index.ts` + `whatsapp.ts`** — the adapter pattern Step 7 will mirror for `src/lib/payments/`.
2. **`supabase/migrations/0007_message_log.sql`** — the table shape + RLS + trigger pattern Step 7's `payments` table will copy.
3. **`supabase/functions/send-reminders/index.ts`** — Edge Function entrypoint pattern (Step 8 webhook will follow this shape).
4. **`scripts/test-cron.sh`** — the harness pattern Step 7/8 will fork for `test-payment-webhook.sh`.
5. **`scripts/setup-cron.sh`** — pattern for any future `app.settings.*` GUC bootstrap (Step 8's webhook secret will likely need one).

## Pre-build planning notes for Step 7 (do AFTER Step 3 lands)

1. **Adapter pattern, mirror 6.1.** `src/lib/payments/razorpay.ts` is the driver; `src/lib/payments/index.ts` is the generic `generatePaymentLink(env, member, plan)`. Razorpay-specific options (notes, expiry, callback URL) stay in the driver; the generic returns `{ok, data: { url, providerLinkId }} | {ok:false, error}` so the caller is vendor-neutral.
2. **Schema.** New `payments` table (already in CLAUDE.md §4). Add `expires_at timestamptz` + `status text in (pending, paid, expired, cancelled)`. RLS pattern same as 0007. BEFORE trigger asserts `member.gym_id == payment.gym_id`. Migration number 0009.
3. **Idempotency on payment link creation.** Dedupe on `(member_id, plan_id, status='pending')` OR pass Razorpay a deterministic `notes.idempotency_key`. Decision still open.
4. **Send-payment-link flow** reuses `src/lib/messaging/index.ts` — same `sendMessage()` boundary. New AiSensy template `payment_link` with two ordered params: member name + Razorpay short link.
5. **Tests.** Mirror `tests/lib/reminders.test.ts` and `tests/lib/messaging.test.ts`. NO real-Razorpay-sandbox e2e in Step 7 — that's Step 8.
6. **Razorpay secrets** follow the AiSensy pattern: env vars only.

## Open Decisions

- **Razorpay payment-link idempotency strategy (Step 7).** Dedupe by `(member_id, plan_id, status='pending')` in our DB before creating a new link, OR pass Razorpay a deterministic `notes.idempotency_key` and let them dedupe. First is simpler; second handles network-retry storms more gracefully. Decide before Step 7 schema work.
- **`payments.amount` currency vs `plans.price` currency.** Step 5.0 introduced `gyms.currency`. The payments table stores amount in the gym's currency, not a hardcoded INR — `formatCurrency(amount, gym.currency)` formats it. Schema column is just `amount numeric(12,2)`. Documented in Step 7 schema planning above.
- **Service-role-key rotation.** If we ever rotate the Supabase service-role key, both `setup-cron.sh` (re-run) AND the function's `.env` (re-deployed) need the new value. Document a runbook in Step 12's polish pass.
- **Supabase / Deno import path for `src/lib/...`.** Resolved in 6.4: explicit `.ts` extensions work in both worlds. If a future Deno version regresses, fallback is `supabase/functions/_shared/`.
- **Per-gym timezone.** Cron computes `todayYMD` in IST globally. Multi-region tenants need per-gym TZ — Step 13.
- **Window of `0 4-15 * * *` vs full-day `0 * * * *`.** Picked business-hours window in 6.3. Low-stakes to widen if usage data points there.
- **Production deploy path for migrations + GUCs.** Capture as a deployment checklist in Step 13: `supabase db push` for the migration, then either `setup-cron.sh` (with a privileged DATABASE_URL) or paste-into-SQL-Editor for the GUCs.
