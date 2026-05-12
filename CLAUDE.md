# CLAUDE.md — MemberMitra

This file gives you (Claude Code) the context, rules, and guardrails to follow whenever you work on this codebase. **Read this fully before writing any code.** Re-read it when starting a new task.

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
4. Show owner a dashboard: active members, expiring this week, monthly revenue
5. Each gym is a separate tenant — they only see their own data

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
- Every query MUST filter by the logged-in user's `gym_id`
- Use Supabase **Row Level Security (RLS) policies** — never rely only on frontend filtering
- A gym owner of Gym A must NEVER be able to read or write data of Gym B, even via API tampering
- Write RLS policies for every table and verify them with tests

### 3.2 Folder Structure

```
/src
  /components       # Reusable UI components
  /pages            # Route-level pages
  /lib              # Supabase client, Razorpay client, WhatsApp client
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
gyms (id UUID, name, owner_email, created_at, plan_type)

-- Gym owner login mapped to a gym
profiles (id UUID = auth.uid, gym_id UUID, full_name, role)

-- Members of each gym
members (id UUID, gym_id UUID, name, phone, email, joined_on, plan_id, current_expiry_date, status)

-- Membership plans (Monthly, Quarterly, Yearly etc.)
plans (id UUID, gym_id UUID, name, duration_days, price_inr)

-- Payment records
payments (id UUID, gym_id UUID, member_id UUID, amount_inr, razorpay_payment_id, paid_on, plan_id)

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

## 8. India-Specific Rules

- Phone numbers: store as `+91XXXXXXXXXX` (E.164 format), validate length is exactly 13
- Currency: always INR, display as `₹1,234` (Indian number formatting with commas at lakh/crore)
- Dates: store UTC, display as DD/MM/YYYY, IST timezone
- GST: invoice generation must allow GST number field (optional in v1)
- WhatsApp templates must be approved through Meta Business — keep template IDs in env config, never hardcode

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

## 12. Build Order (Follow This Sequence)

1. Project scaffold + Supabase setup + auth (signup/login for gym owner)
2. Members table + add/edit/delete member UI
3. Plans table + assign plan to member with expiry date calculation
4. Dashboard: active members, expiring in 7 days, monthly revenue
5. WhatsApp reminder edge function (runs daily via pg_cron)
6. Razorpay payment link generation + send via WhatsApp
7. Razorpay webhook to mark payment as received and extend membership
8. PWA setup (manifest, service worker, install prompt)
9. Polish, mobile testing, error handling
10. Multi-gym signup flow for onboarding new clients

**Do not jump ahead. Each step must hit Definition of Done before moving on.**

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

**End of CLAUDE.md. Always re-read this when starting work on a new task in this repo.**
