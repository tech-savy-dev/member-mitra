# CLAUDE.md — MemberMitra

## 0. AGENT OPERATING INSTRUCTIONS (TOKEN OPTIMIZATION WORKFLOW)

You are operating in an autonomous environment. To keep the context window small and save tokens/costs, you MUST operate in a strict checkpointing system using loop mode. Follow this exact sequence for every task:

### 1. STARTUP: The "Resume" Trigger
Whenever the user types "Resume from handover /loop", your FIRST actions must be:
1. Read `HANDOVER.md` to identify the immediate task and target files.
2. Only open/read the specific codebase files mentioned in the `HANDOVER.md` context. Do NOT read the whole repository.

### 2. EXECUTION
- Work autonomously on the **Next Step** defined in `HANDOVER.md` based on the Build Order below.
- You must write tests, check for errors, and ensure the task is fully complete according to the project rules. Fix errors autonomously within your loop.
- **CRITICAL:** Complete ONLY the current logical step. Do not bleed into the next feature to prevent token bloat.

### 3. CHECKPOINT: Update Handover
Once the step is fully complete, you must STOP building. Overwrite `HANDOVER.md` with this exact structure:
- **Completed:** [Brief summary of what was just built/tested]
- **Next Step:** [The exact next item from the Build Order]
- **Context Files:** [List of specific file paths needed for the Next Step]

### 4. EXIT: Forced Token Optimization
After saving `HANDOVER.md`, you must gracefully exit your loop and output this EXACT message to the user:

> 🛑 **Step Complete & State Saved.** 
> I have updated `HANDOVER.md`. To maintain token efficiency, please:
> 1. Type `/clear` to wipe this session's memory.
> 2. Then type: **`Resume from handover /loop`** to autonomously start the next step.

---

## 1. Project Overview

**Product Name:** MemberMitra
**Type:** Multi-tenant SaaS web app (PWA)
**Target Users:** Gym & fitness center owners in India (later expanding to retail shops and B2B)
**Core Promise:** Automate gym membership tracking, payment collection, and WhatsApp reminders so the owner never has to manually chase members for fees.

### What it does (v1 scope)

1. Track gym members and their membership expiry dates
2. Send automatic WhatsApp reminders before membership expires
3. Generate Razorpay payment links and send via WhatsApp
4. Dashboard UI & Analytics: Active members stats, expiring in 7 days list, plus Recharts visualizations
5. Each gym is a separate tenant — they only see their own data
6. Bulk import members via CSV/Excel to allow seamless onboarding without manual data entry
7. Offline Cash handling: Mark as cash paid + send WhatsApp digital receipt
8. Owner's Daily Summary: End-of-day WhatsApp report cron job to gym owner

### What it is NOT (do not build these without explicit instruction)

- Workout tracking, diet plans, trainer scheduling
- Native mobile apps (PWA only for v1)
- Hardware integrations (biometric, RFID)
- Multi-language UI (English only for v1, Hindi later)
- Complex reporting/analytics beyond the basic dashboard

---

## 2. Tech Stack (Stick to This — Do Not Substitute)

| Layer       | Tool                                              | Reason                                  |
| ----------- | ------------------------------------------------- | --------------------------------------- |
| Frontend    | React + Vite                                      | Fast, simple, mobile-friendly           |
| Styling     | Tailwind CSS                                      | Speed of development                    |
| Charts      | Recharts                                          | Lightweight, responsive React charts    |
| PWA         | vite-plugin-pwa                                   | Installable on mobile home screen       |
| Backend/DB  | Supabase (Postgres + Auth + Row Level Security)   | Multi-tenant out of the box             |
| Payments    | Razorpay (payment links API)                      | India-first, UPI support                |
| WhatsApp    | AiSensy or Interakt API                           | Cheapest WhatsApp Business API in India |
| Hosting     | Vercel (frontend) + Supabase (backend)            | Free tiers, scales easily               |
| Cron jobs   | Supabase Edge Functions + pg_cron                 | For daily reminder runs                 |

**If you think you need a different tool, STOP and ask the user first.**

---

## 3. Architecture Rules (Non-Negotiable)

### 3.1 Multi-Tenant Isolation

- Every table that holds gym data MUST have a `gym_id` (UUID) column
- **CRITICAL:** You MUST add a database index to the `gym_id` column on EVERY table to ensure queries remain blazing fast (0.01s) even with hundreds of thousands of rows.
- Every query MUST filter by the logged-in user's `gym_id`
- Use Supabase **Row Level Security (RLS) policies** — never rely only on frontend filtering
- A gym owner of Gym A must NEVER be able to read or write data of Gym B, even via API tampering
- Write RLS policies for every table and verify them with tests

### 3.2 Folder Structure

```
/src
  /components       # Reusable UI components
  /pages            # Route-level pages
  /lib              # External APIs isolated using the Adapter Pattern
    /payments       # e.g., razorpay.ts (easy to add stripe.ts later)
    /messaging      # e.g., whatsapp.ts (easy to add sms.ts later)
  /hooks            # Custom React hooks
  /utils            # Pure helper functions (date math, formatting)
  /types            # TypeScript types
/supabase
  /migrations       # SQL schema files
  /functions        # Edge functions (reminder cron, payment webhook)
/tests              # All tests live here
```


### 3.3 Code Style

- TypeScript everywhere. No plain JS files.
- Functional components only. No class components.
- Use `async/await`, never raw `.then()` chains.
- Every API call wrapped in try/catch with user-visible error messages.
- No `any` types — use `unknown` and narrow if you must.
- Indian-first defaults: dates in DD/MM/YYYY, currency in INR with ₹ symbol, phone numbers as +91 followed by 10 digits.

---

## 4. Data Model (Core Tables)

```sql
-- Each gym is a tenant
gyms (id UUID, name, owner_email, created_at, plan_type, country DEFAULT 'IN', currency DEFAULT 'INR')

-- Gym owner login mapped to a gym
profiles (id UUID = auth.uid, gym_id UUID, full_name, role)

-- Members of each gym
members (id UUID, gym_id UUID, name, phone, email, joined_on, plan_id, current_expiry_date, status)

-- Membership plans (Monthly, Quarterly, Yearly etc.)
plans (id UUID, gym_id UUID, name, duration_days, price)

-- Payment records
payments (id UUID, gym_id UUID, member_id UUID, amount, payment_gateway_id, paid_on, plan_id)

-- WhatsApp message log (for debugging and audit)
message_log (id UUID, gym_id UUID, member_id UUID, type, status, sent_at, error)
```

Every table needs RLS policies enforcing `gym_id = (select gym_id from profiles where id = auth.uid())`.

---

## 5. Testing Discipline (CRITICAL — DO NOT SKIP)

**You must test every feature thoroughly before claiming it works. Saying "this should work" is not acceptable.**

### 5.1 What to Test

For every feature you build, write or run tests covering:

1. **Happy path** — does the feature work with valid input?
2. **Empty state** — what happens when there's no data?
3. **Error case** — what if the API fails or input is invalid?
4. **Tenant isolation** — can Gym A see Gym B's data? (Should be NO, always test this)
5. **Edge cases specific to the feature** (listed per feature below)

### 5.2 Tools to Use

- **Vitest** for unit tests
- **React Testing Library** for component tests
- **Playwright** for end-to-end tests of critical flows
- For Supabase RLS — write SQL test files that try cross-tenant queries and assert they fail

### 5.3 Verification Workflow (Follow Every Time)

After writing any feature:

1. Run the test suite — `npm test`
2. Run the dev server and manually test the flow in the browser
3. Test on mobile viewport (Chrome DevTools, 375px width)
4. Check console for errors and warnings — there should be ZERO
5. For DB changes — run a query as Gym A, then as Gym B, confirm isolation
6. For WhatsApp/Razorpay — use their sandbox/test mode and verify the actual message/payment link arrives
7. **Only then** report the feature as complete

### 5.4 Edge Cases You Must Always Check

- Member with expired plan → status updates correctly
- Member phone number with/without +91 prefix → handled
- WhatsApp API failure → logged, retried, doesn't crash app
- Razorpay webhook arrives twice → idempotent (don't double-mark as paid)
- Gym owner with 0 members → dashboard shows correct empty state
- Date math across month boundaries → no off-by-one errors
- Timezone — store everything in UTC, display in IST (Asia/Kolkata)

### 5.5 If You Cannot Test Something

If a feature genuinely cannot be tested (e.g., the API requires real credentials and we're in dev), you MUST:

1. Clearly state what was NOT tested
2. List exactly what manual test steps the user should perform
3. Write a TODO comment in the code linking to the untested behavior

**Never silently skip testing.**

---

## 6. Workflow Rules When Working with Me

### 6.1 Before Writing Code

- Restate what you're about to do in 2-3 sentences
- List the files you will create or modify
- Wait for confirmation if the task is ambiguous or involves new dependencies

### 6.2 While Writing Code

- Build in small, reviewable chunks (one feature at a time)
- Commit logically (one concern per commit)
- Use clear commit messages: `feat: add member expiry reminder cron`

### 6.3 After Writing Code

- Run tests and show me the output
- Show a brief summary of what changed
- Flag anything you couldn't test or are uncertain about
- Do NOT mark the task done until tests pass and manual verification is complete

### 6.4 If You Get Stuck

- Stop and ask. Do not guess.
- Do not invent API endpoints, library functions, or env variables.
- If a library behavior is unclear, read its actual docs (use web fetch if available) — do not assume.

---

## 7. Security Rules

- Never log sensitive data: passwords, full card numbers, Razorpay secrets, WhatsApp tokens
- All secrets in `.env` files — never commit them
- Razorpay webhook signatures MUST be verified before trusting payment status
- Use Supabase service-role key ONLY in edge functions, never in frontend
- Sanitize all user input before storing
- Rate-limit auth endpoints to prevent brute force

---

## 8. Regional & Localization Rules (India First, but Future-Proof)

- **Do NOT hardcode currency symbols or country codes in the UI.**
- **Currency:** Default to INR (`₹`) for V1, but you MUST use a utility function like `formatCurrency(amount, currencyCode)` everywhere in the app.
- **Phone Numbers:** Default to `+91` for V1, but use a utility function like `formatPhone(number, countryCode)` and store all numbers in E.164 format.
- **Dates:** Store everything in UTC. Display in the gym's local timezone (default to IST/Asia/Kolkata for V1) using a helper function.
- **Adapters:** Payments and Messaging MUST be abstracted. The UI components should call generic functions like `generatePaymentLink()` or `sendMessage()`, NOT Razorpay or AiSensy specific methods directly.

---

## 9. Performance & Mobile Rules

- Initial bundle under 200KB gzipped
- Page load under 2 seconds on 3G simulation
- All buttons/inputs at least 44x44 px on mobile (Apple HIG standard)
- Forms work with mobile keyboards (use correct `inputMode` and `type`)
- Test on Chrome DevTools mobile view at 375px width before declaring done

---

## 10. Communication Style

When you respond to me:

- Be direct, no fluff or excessive apologies
- Show file paths in backticks
- For long outputs, summarize first then show details
- If I ask for code, show the code — don't just describe it
- If I'm wrong about something, tell me clearly with reasoning

---

## 11. Definition of Done (Apply to Every Feature)

A feature is "done" only when ALL of these are true:

- [ ] Code is written and follows the rules in this file
- [ ] Tests are written and passing
- [ ] Manually verified in browser (desktop + mobile viewport)
- [ ] Tenant isolation verified (where applicable)
- [ ] External integrations verified end-to-end (where applicable)
- [ ] No console errors or warnings
- [ ] No `any` types or TODO-without-context comments
- [ ] Updated the README if user-facing behavior changed

If even one is missing, the feature is NOT done.

---

## 13. Design System

Visual language, colors, typography, spacing, components, and the do's/don'ts list
all live in **[docs/DESIGN.md](./docs/DESIGN.md)**. Read it before building any UI.

Quick summary so you don't go off-pattern:

- **Brand palette** — Indigo + Saffron (indigo-700 `#4338ca` primary, amber-500 `#f59e0b` accent, warm stone neutrals)
- **Font** — Inter, weights 400/500/600 only
- **Default radius** — 8 px on buttons + inputs, 12 px on cards, 16 px on modals
- **Default shadow** — `shadow-sm` at rest, `shadow-lg` only on popovers/modals
- **Spacing** — strict 4 / 8 px grid; no random padding values
- **Icons** — Lucide React, 20 px default, `currentColor` only
- **Motion** — 150–250 ms; Framer Motion only for dialogs / page transitions
- **Dark mode** — first class via Tailwind `class` strategy
- **Components** — primitives in `src/components/ui` built on Radix + cva; never inline a button or input style in a page

If you find yourself reaching for a new color, font, radius, or layout: STOP, read
`docs/DESIGN.md`, and update it in the same PR if a genuine new pattern is justified.

---

## 12. Build Order (Follow This Sequence)

1. Project scaffold + Supabase setup + auth (signup/login for gym owner)
2. Members table + add/edit/delete member UI
3. Bulk Import feature: React dropzone + CSV/Excel parsing. MUST include 'current_expiry_date' in the CSV template so WhatsApp reminders work immediately for migrated gyms. Ignore historical payments for V1.
4. Plans table + assign plan to member with expiry date calculation
5. Dashboard UI & Analytics: Active members stats, expiring in 7 days list, plus Recharts visualizations (Monthly Revenue Bar Chart, Member Growth Line Chart, Payment Method Pie Chart).
6. WhatsApp reminder edge function (runs daily via pg_cron) — CRITICAL: You must implement batching logic (e.g., process and send 50 messages at a time) so the server does not time out at scale.
7. Razorpay payment link generation + send via WhatsApp
8. Razorpay webhook to mark payment as received and extend membership
9. Offline Cash handling: Mark as cash paid + send WhatsApp digital receipt
10. Owner's Daily Summary: End-of-day WhatsApp report cron job to gym owner
11. PWA setup (manifest, service worker, install prompt)
12. Polish, mobile testing, error handling
13. Multi-gym signup flow for onboarding new clients
14. Role-based access (V1): fixed `owner / manager / staff` roles backed by a permission-key abstraction. Every UI gate MUST call `useHasPermission(key)` and every RLS policy MUST call a `has_permission(uid, key)` Postgres helper — NEVER hardcode `role === 'owner'` anywhere. The permission keys and the role→keys map live in `src/lib/permissions.ts` (and a mirrored SQL function). This is non-negotiable: it preserves the V1.1 upgrade path (DB-backed configurable roles) without rewriting every call site. See §14 for the full architecture rules and the role permission matrix.
15. Polish + launch prep: marketing landing page at `/`, final mobile QA at 375 px, error-surface sweeps, Lighthouse pass on the production build.

**Do not jump ahead. Each step must hit Definition of Done before moving on.**

---

## 14. Role-Based Access Control (V1 — Fixed Roles with Permission Abstraction)

V1 ships three fixed roles per gym: **owner / manager / staff**. The role
list is hard-coded for V1 but the *enforcement plumbing* is permission-key
based so V1.1 can swap in fully configurable roles (§15) without touching a
single call site.

### 14.1 The Roles (mental model)

- **owner** — the boss. Full access to everything (members, plans,
  payments, settings, invites, financials).
- **manager** — trusted operations right-hand (senior trainer, business
  partner). Runs the gym day-to-day but **never touches money**: no
  payments page, no payment collection, no revenue analytics. Can edit
  plans (incl. prices — prices are setup config, not payment records).
- **staff** — front-desk cashier (friend / relative covering the desk).
  Handles member walk-ins and collects payments, but **can't change
  pricing, see aggregate revenue, edit gym settings, or invite users**.
  Can view individual payment rows (for receipt lookup) but never roll
  them up into a P&L.

### 14.2 Permission Architecture (NON-NEGOTIABLE)

1. **Permission keys are the contract.** Every gateable surface is named
   by a permission key like `payments.viewTotals`,
   `members.delete`, `settings.editGym`. Keys live in a single registry
   at `src/lib/permissions.ts` exported as `PERMISSIONS`.
2. **Role → keys map lives next to the registry.** A `ROLE_PERMS:
   Record<Role, ReadonlyArray<PermissionKey>>` constant holds the three
   role assignments per §14.4 below. **This is the only place that knows
   about specific roles.**
3. **UI gates use `useHasPermission(key)` ONLY.** Never write
   `if (role === 'owner')` or `if (role !== 'staff')` anywhere in a
   component, page, or hook. The lint rule for this is enforced by code
   review (and ideally an eslint custom rule in a later sub-step).
4. **RLS policies use a Postgres `has_permission(uid uuid, key text)`
   function.** Every owner-only / manager-only write policy reads from
   this function, not from `profiles.role` directly. The function does
   the same lookup the frontend does, in SQL.
5. **Server-side enforcement is the source of truth.** UI gating is for
   UX; RLS is for security. Removing a UI gate must never grant access
   the RLS policy denies.

### 14.3 What `profiles.role` actually is

A single column with a CHECK constraint: `role IN ('owner', 'manager',
'staff')`. Each profile has exactly one role. Owner is the gym creator;
manager + staff are invited through the Settings → Invite flow
(owner-only). Per-gym, there must be at least one owner at all times —
the last owner cannot be demoted or removed.

### 14.4 V1 Permission Matrix

UI gates and RLS policies MUST check by permission key, not by role
string. Adding a new gateable surface = add a key to `PERMISSIONS`,
assign it in `ROLE_PERMS`, and update this table in the same PR.

| Permission key | owner | manager | staff |
|---|---|---|---|
| `dashboard.viewMemberStats` | ✓ | ✓ | ✓ |
| `dashboard.viewExpiring` | ✓ | ✓ | ✓ |
| `dashboard.viewRevenue` | ✓ | ✗ | ✗ |
| `dashboard.viewPaymentMix` | ✓ | ✗ | ✗ |
| `members.view` | ✓ | ✓ | ✓ |
| `members.create` | ✓ | ✓ | ✓ |
| `members.edit` | ✓ | ✓ | ✓ |
| `members.delete` | ✓ | ✓ | ✗ |
| `members.bulkImport` | ✓ | ✓ | ✗ |
| `plans.view` | ✓ | ✓ | ✓ |
| `plans.edit` | ✓ | ✓ | ✗ |
| `payments.viewRows` | ✓ | ✗ | ✓ |
| `payments.viewTotals` | ✓ | ✗ | ✗ |
| `payments.collectCash` | ✓ | ✗ | ✓ |
| `payments.sendLink` | ✓ | ✗ | ✓ |
| `reminders.view` | ✓ | ✓ | ✓ |
| `settings.editGym` | ✓ | ✗ | ✗ |
| `settings.inviteUsers` | ✓ | ✗ | ✗ |

### 14.5 Testing Discipline for RBAC

Per §5, every gated surface needs at least these tests:

1. **Happy path per role.** Owner sees and can act; manager / staff see
   the gated state (hidden, disabled, or read-only depending on the
   spec).
2. **RLS round-trip.** A staff user POSTing a `plans.update` row must
   get a 403 from Supabase, not just a frontend block. Write a SQL test
   asserting the policy denies it.
3. **Demotion safety.** Removing the last owner of a gym must fail at
   the DB level (CHECK / trigger).
4. **Cross-tenant + cross-role.** Staff in Gym A cannot read or write
   Gym B's data, even if Gym B has a staff user with the same key.
   (Combines §3.1 with §14.)

### 14.6 What NOT to Build in V1

Per the hybrid-RBAC decision, the following are explicitly OUT of V1
scope and deferred to §15:

- Custom role creation / deletion / renaming.
- Per-permission checkbox grid UI (transfer-list).
- Multiple roles per user.
- Role hierarchies or inheritance.
- DB-backed `roles` / `permissions` / `role_permissions` tables.

If a feature ticket asks for any of these, STOP and confirm with the
user before building — it's a V1.1 promotion, not a V1 sub-step.

---

## 15. V1.1 — Post-Launch Roadmap (NOT in V1)

Items deferred until V1 has shipped and real users have validated the
fixed-role assumption. Listed here so future agents don't accidentally
roll them into a V1 sub-step.

- **Configurable RBAC.** Replace the hard-coded `ROLE_PERMS` map (§14.2)
  with four new tables: `roles (gym_id, name)`, `permissions (key)`,
  `role_permissions (role_id, permission_key)`, `user_roles (user_id,
  role_id)`. Add a role management screen with a transfer-list UI
  (all permissions on the left, assigned permissions on the right).
  **Zero call-site changes required** if §14 was built correctly —
  `useHasPermission` and `has_permission()` swap their source of truth
  from the in-memory map to a DB read. Migration sub-steps will live
  in a future build-order extension.
- **Hindi UI translations** (CLAUDE.md §1 keeps V1 English-only).
- **Workout / diet / trainer modules** (CLAUDE.md §1 explicitly excludes
  these from V1; rethink only after V1 traction).
- **Native mobile apps** (CLAUDE.md §1 — PWA-only for V1).
- **Hardware integrations** (biometric, RFID — CLAUDE.md §1).
- **Multi-role per user** (e.g. a user who is `manager` in Gym A and
  `staff` in Gym B). The current `profiles.role` column assumes one
  user maps to one gym; multi-gym staff would need `user_roles` to
  carry `gym_id` too. Punt until a real customer asks.

---

**End of CLAUDE.md. Always re-read this when starting work on a new task in this repo.**
