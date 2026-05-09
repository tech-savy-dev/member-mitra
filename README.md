# MemberMitra

Multi-tenant SaaS web app for gym owners in India to track members, send WhatsApp reminders, and collect payments via Razorpay.

See [CLAUDE.md](./CLAUDE.md) for the full project context, architecture rules, and build order.

## Setup

### Prerequisites

- Node.js 20+ (tested on 21)
- A Supabase project — create one at https://supabase.com

### Local development

1. Copy the environment template:
   ```sh
   cp .env.example .env.local
   ```
2. Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from your Supabase project (Settings → API).
3. Install dependencies:
   ```sh
   npm install
   ```
4. Start the dev server:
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
