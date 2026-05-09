# MemberMitra

Multi-tenant SaaS web app for gym owners in India to track members, send WhatsApp reminders, and collect payments via Razorpay.

See [CLAUDE.md](./CLAUDE.md) for the full project context, architecture rules, and build order.

## Setup

### Prerequisites

- Node.js 20+ (tested on 21)
- Docker Desktop (for local Supabase)
- Supabase CLI — install via `brew install supabase/tap/supabase`, or download a binary from https://github.com/supabase/cli/releases

### Local Supabase

The full Supabase stack (Postgres + Auth + Studio) runs locally in Docker via the Supabase CLI:

```sh
supabase start          # first run pulls ~1 GB of images
supabase db reset       # apply all migrations to a clean DB
supabase status -o env  # print URLs + keys
supabase stop           # shut everything down
```

When the stack is running:
- API:    http://127.0.0.1:54321
- Studio: http://127.0.0.1:54323 (dashboard for inspecting tables, auth, logs)
- Mail:   http://127.0.0.1:54324 (Mailpit — catches confirmation emails locally)
- DB:     `postgresql://postgres:postgres@127.0.0.1:54322/postgres`

The local stack uses fixed demo keys (committed in `.env.local`). They are NOT real secrets.

### App development

1. Copy the environment template once:
   ```sh
   cp .env.example .env.local
   ```
   The committed `.env.local` already points at local Supabase; no edits needed for local dev.
2. Install dependencies:
   ```sh
   npm install
   ```
3. Start the dev server:
   ```sh
   npm run dev
   ```
   The app will be served at http://localhost:5173.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start Vite dev server |
| `npm run build` | Production build (typechecks first) |
| `npm run preview` | Preview the production build locally |
| `npm run typecheck` | Run TypeScript compiler without emitting |
| `npm test` | Run Vitest unit/component tests once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run test:e2e` | Run Playwright end-to-end tests |

## Project status

Following the 10-step build order in [CLAUDE.md §12](./CLAUDE.md#12-build-order-follow-this-sequence).

Currently in progress: **Step 1 — project scaffold + Supabase setup + auth.**
