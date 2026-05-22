# HANDOVER

## Current Status

**Step 11 (PWA setup) complete.** MemberMitra now ships a Workbox-generated
service worker, a Web App Manifest, brand-aligned icon set, and an in-app
install CTA. Android Chrome / Edge / Samsung Internet will surface the
"Install MemberMitra" banner; iOS Safari users add it via the Share sheet
(`beforeinstallprompt` doesn't fire on iOS).

Suite: typecheck **0** · vitest **678/678** (was 672, +6 new from
`tests/pwa.test.ts` + `tests/components/pwa/InstallPrompt.test.tsx`) ·
build main **193.32 KB gz** (was 192.34, +0.98 KB for the InstallPrompt +
helper) + new `workbox-window.prod.es5` chunk **2.34 KB gz** · RLS
**101 PASS / 0 FAIL** (unchanged -- no schema deltas).

```
$ npx tsc --noEmit                                  # exit 0
$ npx vitest run                                    # 678 passed (42 files)
$ npm run build
dist/manifest.webmanifest                   0.65 kB
dist/assets/index-QAsbpkFd.js             705.23 kB │ gzip: 193.32 kB
dist/assets/workbox-window.prod.es5-*.js    5.71 kB │ gzip:   2.34 kB
PWA v1.3.0  mode generateSW  precache 28 entries (1632.39 KiB)
  dist/sw.js
  dist/workbox-9c191d2f.js
$ npm run test:rls                                  # 101 PASS, 0 FAIL
```

### Locked decisions resolved at Step 11 entry

| # | Decision | Resolution |
|---|---|---|
| 1 | Track A (PWA) vs Track B (owner_phone UI) | **Track A** confirmed by user. Track B remains the natural Step-12 polish task. |
| 2 | Workbox runtime-cache scope | **Static asset bundle only.** No NetworkFirst caching for Supabase REST GETs -- billing data freshness > stale-while-revalidate UX (CLAUDE.md sec 5.4 / 8). The precache covers JS/CSS/HTML/SVG/PNG/ICO/webmanifest globs; `navigateFallback: '/index.html'` keeps client-side router deep links working offline once the shell is precached. |
| 3 | Install-prompt placement | **AppShell footer.** Persistent, non-modal, hidden when no `beforeinstallprompt` event is captured (component returns null → wrapper div is `:empty` via `empty:hidden`). |
| 4 | Icon generation | **`@vite-pwa/assets-generator`** as a devDep with `minimal-2023` preset. Reproducible via `npm run gen:pwa-assets`; source of truth is `public/logo.svg`. The source SVG places the white "M" inside the central 80% safe zone so the maskable PNG survives any Android adaptive-icon shape mask. |
| 5 | Dev-mode SW registration | **Disabled** (`devOptions.enabled: false`). `vite dev` should not trap mock data behind a precached SW; the prod path is exercised via `npm run build && npm run preview`. |
| 6 | Update strategy | **`registerType: 'autoUpdate'`** with `immediate: true`. New deploys swap in on next navigation -- no reload prompt for v1; a billing app's "refresh = latest" intuition wins over the modal interruption. |

### What shipped -- Step 11

**`vite.config.ts` (MODIFIED)** -- registers `VitePWA` in the plugin array:
- `registerType: 'autoUpdate'`, `devOptions.enabled: false`.
- Workbox `globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}']`
  precaches everything in the build output (28 entries, ~1.6 MiB).
- `navigateFallback: '/index.html'` keeps React-Router routes resolvable
  from the precache once the shell is installed.
- `includeAssets` lists the static brand files outside the build hash:
  favicon.ico, favicon.svg, apple-touch-icon-180x180.png, logo.svg.
- Manifest fields: name + short_name "MemberMitra", brand-aligned
  `theme_color: '#4338ca'` (indigo-700 from docs/DESIGN.md),
  `background_color: '#fafaf9'` (stone-50, matches AppShell light bg),
  `display: 'standalone'`, `orientation: 'portrait'`, `lang: 'en-IN'`,
  `categories: ['business','productivity','finance']`.
- Icons array: pwa-64, pwa-192, pwa-512 (PNG), plus
  maskable-icon-512x512.png with `purpose: 'maskable'`.

**`src/pwa.ts` (NEW)** -- single-responsibility SW registration helper:
- Imports `registerSW` from `virtual:pwa-register` (provided by
  vite-plugin-pwa), funnels through it instead of calling
  `navigator.serviceWorker.register()` directly so the generated SW URL
  stays in lockstep with the build.
- Guards on `typeof window !== 'undefined'` + `'serviceWorker' in navigator`.
  This makes the helper unit-testable under jsdom (which omits both) and
  no-ops gracefully on browsers without SW support.
- Called once from `src/main.tsx` after `createRoot().render()`.

**`src/components/pwa/InstallPrompt.tsx` (NEW)** -- the AppShell-footer CTA:
- Listens for `beforeinstallprompt` on window, captures + stashes the
  event with `event.preventDefault()` so the browser's mini-infobar
  doesn't compete with our CTA.
- Renders nothing in any of three cases: (a) the app is already running
  in `display-mode: standalone` (or iOS `navigator.standalone`), (b) the
  user dismissed the prompt this session (sessionStorage key
  `mm.installPrompt.dismissed`), (c) `beforeinstallprompt` hasn't fired
  yet.
- Install button calls `event.prompt()` then awaits `userChoice`; either
  outcome clears the deferred event so the CTA disappears. Browsers won't
  refire `beforeinstallprompt` in the same session, so it's effectively
  one-shot per page load.
- Dismiss (X) button writes the sessionStorage flag and clears state.
- Visual: gradient-tile icon (indigo-400→700) + "Install MemberMitra" +
  one-line value prop ("Add to your home screen for one-tap access.") +
  primary Install button + ghost dismiss button. Echoes the
  `src/components/Logo.tsx` gradient + tile shape per the user feedback
  on premium/mesmerizing UI.
- TypeScript: declares `BeforeInstallPromptEvent` inline because the type
  is still a proposal and absent from lib.dom.d.ts.

**`src/components/layout/AppShell.tsx` (MODIFIED)** -- adds the
InstallPrompt slot:
- New `<div class="... empty:hidden">` after `<main>` inside the same
  flex-col wrapper. When InstallPrompt returns null, the wrapper has no
  DOM children → `:empty` matches → `display: none`. Zero layout cost
  pre-install.
- Sized to match the inner `max-w-6xl` container of `<main>` so the CTA
  card aligns with page content.

**`src/main.tsx` (MODIFIED)** -- imports `registerServiceWorker` from
`./pwa` and calls it after `createRoot().render(...)`.

**`src/vite-env.d.ts` (MODIFIED)** -- adds
`/// <reference types="vite-plugin-pwa/client" />` so
`virtual:pwa-register` resolves under `tsc --noEmit`.

**`pwa-assets.config.ts` (NEW)** -- declares the icon-generation pipeline:
- `minimal-2023` preset, source `public/logo.svg`.
- Generated artifacts live in `public/` alongside the source so Vite
  copies them verbatim to `dist/`.

**`public/logo.svg` (NEW)** + **`public/favicon.svg`** (hand-copy) -- the
512×512 brand-mark source. Indigo linear gradient (#818cf8 → #6366f1 →
#4338ca) at 45°, white "M" stroke. Identical visual to
`src/components/Logo.tsx` (which used the 40×40 viewBox).

**`public/pwa-64x64.png`, `public/pwa-192x192.png`, `public/pwa-512x512.png`,
`public/maskable-icon-512x512.png`, `public/apple-touch-icon-180x180.png`,
`public/favicon.ico` (NEW)** -- emitted by the assets-generator.
Regenerate with `npm run gen:pwa-assets`.

**`index.html` (MODIFIED)** -- updated `meta[name=theme-color]` from
`#4f46e5` (indigo-600 -- wrong) to `#4338ca` (indigo-700, matches
docs/DESIGN.md). Added `<link rel="icon">` (ico + svg) and
`<link rel="apple-touch-icon">`. The manifest link is auto-injected by
vite-plugin-pwa at build time.

**`package.json` (MODIFIED)** -- added `gen:pwa-assets` script
(`pwa-assets-generator`), `vite-plugin-pwa@^1.3.0` and
`@vite-pwa/assets-generator@^1.0.2` devDeps.

**`README.md` (MODIFIED)** -- new `## Progressive Web App` section
between `## Scripts` and `## Edge function secrets`. Covers install flow,
SW scope, icon regeneration, iOS caveat, and dev-mode SW behavior. Also
adds `gen:pwa-assets` row to the Scripts table.

**`tests/pwa.test.ts` (NEW, 2 tests)** -- covers `registerServiceWorker`:
- (1) Forwards `{ immediate: true }` to `virtual:pwa-register` when
  `navigator.serviceWorker` is present.
- (2) No-ops silently when `navigator.serviceWorker` is absent (the
  jsdom default).
- Uses `vi.mock('virtual:pwa-register', ...)` to stub the runtime.

**`tests/components/pwa/InstallPrompt.test.tsx` (NEW, 4 tests)** -- covers
the CTA component:
- (1) Hidden before `beforeinstallprompt` fires.
- (2) Surfaces the region after `beforeinstallprompt`; clicking Install
  calls `event.prompt()` and clears the CTA after `userChoice` resolves.
- (3) Dismiss button hides the CTA and persists `mm.installPrompt.dismissed`
  in sessionStorage; a fresh mount + fresh event stays hidden.
- (4) Hidden when `matchMedia('(display-mode: standalone)').matches` is
  true (already installed).
- Mocks `window.matchMedia` per-test (jsdom omits it).

## Next Steps

**Step 11 (PWA setup) is functionally complete.** Per CLAUDE.md §12 the
next item is **Step 12 -- Polish, mobile testing, error handling**.

Step 12 is a sweep, not a single deliverable. A reasonable sub-step
ordering for the next session:

### Step 12.1 -- Owner-phone collection UI (was deferred Track B)

The daily-summary cron (Step 10) silently noops on every freshly
onboarded gym because `gyms.owner_phone` defaults to the `+910000000000`
placeholder. UI to collect the real phone is the highest-value polish
item -- it unlocks the daily-summary feature for production.

- Add `owner_phone` to `SettingsPage` form (gym profile). E.164
  validation matches the 0012 column CHECK.
- Pre-populate from the current `gyms` row; surface a yellow banner on
  Dashboard when `owner_phone` is still the placeholder so existing
  owners know they're muted.
- Single source of truth for "is this gym muted": reuse
  `src/lib/dailySummary/resolveOwnerRecipient.ts` (extracted at 10.1.c.iii).

### Step 12.2 -- Mobile viewport sweep

CLAUDE.md §9 mandates testing at 375px width. Walk every page (Dashboard,
Members, Plans, Payments, Reminders, Settings, StyleGuide) at 375 / 414
viewports, fix overflow / touch-target / keyboard-mode issues. Likely
suspects: dense tables (`MembersPage`, `PaymentsPage`), the bulk-import
dropzone overflow, dialog widths on small screens.

### Step 12.3 -- Error-state coverage

Walk each page's loading / empty / error states. Standardize toast vs
inline-banner conventions (currently inconsistent). Catch unhandled
promise rejections in the supabase-js client wrapper.

### Step 12.4 -- Lighthouse PWA audit

Run Lighthouse against the production build, fix any "Installability"
warnings. Confirm the install banner fires on a real Android device
(macOS Chrome DevTools mobile emulation does NOT trigger
`beforeinstallprompt` -- you need an actual mobile UA or `chrome://flags`
override).

### Recommendation

Default to **Step 12.1 (owner-phone UI)** first because it's the only
item that unblocks a shipped backend feature (daily-summary) for
production rollout. 12.2-12.4 are polish that doesn't gate any user-
facing feature.

## Files to consult on resume for Step 12.1 (owner-phone UI)

1. **`HANDOVER.md`** -- this file's "Step 12.1" section.
2. **`CLAUDE.md`** -- §9 (Mobile rules), §3.3 (formatPhone util),
   §11 (Definition of Done -- a banner needs tests too).
3. **`src/pages/SettingsPage.tsx`** -- the form's current shape.
4. **`src/lib/dailySummary/resolveOwnerRecipient.ts`** -- the
   placeholder-detection logic to reuse in the banner.
5. **`supabase/migrations/0012_gyms_owner_phone.sql`** -- the column
   CHECK + placeholder default to match in client-side validation.
6. **`src/pages/DashboardPage.tsx`** -- host for the "you're muted"
   banner (top of page above the analytics grid).
7. **`src/utils/`** -- look for existing `formatPhone` / `validatePhone`
   helpers before writing new ones.

## Manual verification still owed (autonomous test gap)

CLAUDE.md §5.5 requires explicit callout when manual verification was
skipped. The autonomous loop ran the suite but did NOT exercise these:

1. **Real-device install banner.** Need to load
   `npm run preview` (or the staging Vercel deploy) on an Android
   phone in Chrome and confirm: (a) the in-app InstallPrompt surfaces,
   (b) Install button triggers the OS prompt, (c) installed app launches
   in standalone mode with the right icon + theme color.
2. **iOS Safari Share-sheet install.** Manually add to home screen on
   iOS and confirm the apple-touch-icon-180x180.png renders correctly.
3. **375px viewport sweep of the new InstallPrompt CTA.** Did not
   manually verify the CTA's truncation on the narrowest mobile width
   when the gym name + page chrome compete for space.
4. **Service-worker update flow.** Did not deploy two consecutive
   builds and confirm `registerType: 'autoUpdate'` swaps in the new SW
   on next navigation without user action.

These should be exercised during the Step 12.4 Lighthouse pass.

## Patterns to Reuse (validated through Step 11)

Prior patterns intact. New patterns from Step 11:

113. **NEW (Step 11): Generate PWA assets from a single source SVG via
     `@vite-pwa/assets-generator` + a checked-in `pwa-assets.config.ts`.**
     The `minimal-2023` preset emits favicon.ico, apple-touch, pwa-64/192/512,
     and maskable-512 from one source. Keep the source at `public/logo.svg`
     so generated artifacts land in `public/` directly (no post-move
     step). Apply the same shape when a future brand refresh ships:
     update `public/logo.svg`, run `npm run gen:pwa-assets`, commit the
     new PNGs.

114. **NEW (Step 11): The SVG source pre-pads the M into the central
     80% maskable safe zone.** This means the same source serves both
     the transparent and maskable PNG outputs without needing two
     separate sources or per-variant generation config. The path
     coordinates (`M141 358V154L256 282L371 154V358`) center the M
     inside a ~205px-radius circle from canvas center (256,256) --
     well inside the 80% safe-zone diameter (~410px). Apply when adding
     any future icon: keep the meaningful glyph inside the safe zone
     so a single source generates both variants.

115. **NEW (Step 11): Funnel SW registration through
     `virtual:pwa-register` rather than calling
     `navigator.serviceWorker.register()` directly.** The plugin
     generates the SW URL + workbox boot wiring; bypassing it
     guarantees drift the moment the plugin's build output changes.
     The thin `src/pwa.ts` helper also serves as the unit-test seam:
     `vi.mock('virtual:pwa-register', ...)` lets us assert registration
     fires under jsdom without touching real navigator.serviceWorker.

116. **NEW (Step 11): InstallPrompt component is a self-contained
     listener that returns null until the browser arms it.** No
     props, no context, no parent state. The AppShell footer slot
     wraps it in `empty:hidden` so the layout cost is zero
     pre-install. Apply this shape for any other "show only when
     browser fires X event" UI (e.g., update-available toast).

117. **NEW (Step 11): Echo the Logo's gradient + rounded-tile shape
     in PWA-adjacent UI.** The InstallPrompt's leading icon uses the
     same indigo gradient (400→500→700) + rounded-rect shape as the
     `<Logo>` component and the generated app icon. This reinforces
     brand recognition the user already built in the chrome.
     Apply to any new component the user encounters BEFORE app load
     (splash, install banner, error fallback).

118. **NEW (Step 11): Disable `vite-plugin-pwa` in dev
     (`devOptions.enabled: false`).** A precache + SW interception
     in dev makes mock data sticky across reloads -- developers will
     spend hours debugging "why isn't my fresh data showing." The
     prod-only path is exercised via `npm run build && npm run preview`,
     which is documented in the README's new PWA section.

## Known Open Items (Not Blocking)

Same as prior handover. New Step 11 ones:

- **NEW (Step 11): No real-device verification of the install banner.**
  See "Manual verification still owed" above. Chrome DevTools mobile
  emulation does not trigger `beforeinstallprompt`; only a real Android
  UA on HTTPS does. The InstallPrompt is silently tested via dispatched
  events in jsdom, which gives behavioral coverage but not browser
  eligibility-check coverage.

- **NEW (Step 11): No PWA-specific Playwright E2E test.** Could add a
  smoke that loads `/`, asserts `/manifest.webmanifest` is reachable
  with a 200 + valid JSON, and asserts the SW registers (via
  `window.navigator.serviceWorker.ready`). Deferred to Step 12.4
  (Lighthouse audit) where the same checks are required anyway.

- **NEW (Step 11): The vite-plugin-pwa install pulled in 289 new
  packages (Workbox + sharp + their transitive trees).** `npm audit`
  reports 7 vulnerabilities (6 moderate, 1 high) -- none in the
  hot path (all in dev-dep transitive trees). Worth a follow-up
  `npm audit fix` pass during Step 12 polish.

- **NEW (Step 11): InstallPrompt has no analytics.** We don't know how
  many owners see the CTA vs accept the prompt vs dismiss. Worth
  wiring once Step 12.3 standardizes the error/event reporting layer
  (currently each page rolls its own toasts).

## Context Pointers (open in order on resume for Step 12.1)

1. **`HANDOVER.md` + `CLAUDE.md`** -- §9 (Mobile rules) + §12 step 12 +
   §3.3 (formatPhone util); the Step 12.1 section above.
2. **`src/pages/SettingsPage.tsx`** -- current form shape.
3. **`src/lib/dailySummary/resolveOwnerRecipient.ts`** -- reuse the
   placeholder detection in the banner.
4. **`supabase/migrations/0012_gyms_owner_phone.sql`** -- column CHECK
   + placeholder default for client-side validation parity.
5. **`src/pages/DashboardPage.tsx`** -- host for the muted-state banner.
6. **`src/utils/`** -- check for existing `formatPhone` / `validatePhone`
   before writing new helpers.

## Open Decisions

Same as prior handover. New post-Step-11 ones:

- **NEW post-Step-11:** Step 12.1 (owner-phone UI) vs Step 12.2 (mobile
  sweep) for the first sub-step of Step 12. Default proposal: 12.1
  because it unblocks a shipped backend feature for production.

- **NEW post-Step-11:** Where to surface the "you're muted" banner --
  top of DashboardPage only, or also on SettingsPage at the
  `owner_phone` field? Default proposal: both -- Dashboard banner
  for discoverability, inline SettingsPage hint for fix-in-place.

- **NEW post-Step-11:** Should `InstallPrompt` also offer a "Don't ask
  again" option in addition to per-session dismiss? Default proposal:
  not yet -- the browser already remembers user-level dismissals via
  the engagement heuristic; adding our own per-user persistence
  duplicates that without clear value until we have install-funnel
  analytics (Step 12.3).
