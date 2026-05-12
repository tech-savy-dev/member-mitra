# MemberMitra Design System

This is the canonical design language for MemberMitra. Every UI built in this repo
must conform to it. When in doubt, prefer the patterns and tokens defined here over
inventing new ones; if you genuinely need to add one, update this file in the same
PR so the next person finds it.

Read this top-to-bottom before building any new component or page.

---

## 1. Philosophy

MemberMitra is a B2B fintech-adjacent product for Indian gym owners. The owner is
not a designer; she's a busy operator on a phone between sessions. Design must be:

- **Minimal.** Whitespace is information. Empty surfaces are calm, not lazy.
- **Deliberate.** Every padding value comes from the 4 px / 8 px grid below.
- **Quiet.** Rich color shows up in CTAs, badges, and tasteful accents — not
  background gradients or busy patterns.
- **Trustworthy.** Money is involved. Sharp typography, predictable affordances,
  no whimsy in critical actions.
- **Fast.** No spinners on full screens; loading states use skeletons. Animations
  are 150–250 ms and never block input.
- **Mobile-first.** Every screen is designed at 375 px and only then expanded to
  larger breakpoints. Sidebar collapses to bottom nav. Tap targets ≥ 44 × 44 px
  (Apple HIG).

Reference quality bar: Linear, Stripe Dashboard, Razorpay Dashboard, Notion,
Vercel. NOT generic Tailwind admin templates.

---

## 2. Brand color palette — "Indigo + Saffron"

Single accent + warm cream neutrals + sparing semantic colors. Indigo signals
professional trust; saffron is a quiet, tasteful nod to India without national-flag
clichés.

### Light mode

| Role          | Hex        | Tailwind     | Use                                           |
| ------------- | ---------- | ------------ | --------------------------------------------- |
| Primary       | `#4338ca`  | indigo-700   | Default brand surface (buttons, links, brand) |
| Primary hover | `#4f46e5`  | indigo-600   | Hover state                                   |
| Primary press | `#3730a3`  | indigo-800   | Active / pressed                              |
| Primary tint  | `#eef2ff`  | indigo-50    | Subtle backgrounds, badges                    |
| Accent        | `#f59e0b`  | amber-500    | Sparingly: highlights, "new" badges, deltas   |
| Accent tint   | `#fef3c7`  | amber-100    | Soft amber backgrounds                        |
| Bg            | `#fafaf9`  | stone-50     | App background — warm cream                   |
| Surface       | `#ffffff`  | white        | Cards, raised surfaces                        |
| Surface alt   | `#f5f5f4`  | stone-100    | Inset surfaces (table headers, code)          |
| Border        | `#e7e5e4`  | stone-200    | Default border                                |
| Border strong | `#d6d3d1`  | stone-300    | Active state borders                          |
| Text          | `#0a0a0a`  | neutral-950  | Primary text                                  |
| Text muted    | `#525252`  | neutral-600  | Secondary text                                |
| Text faint    | `#a3a3a3`  | neutral-400  | Placeholder, hints                            |

### Semantic

| Role     | Hex        | Tailwind     | Tint        |
| -------- | ---------- | ------------ | ----------- |
| Success  | `#10b981`  | emerald-500  | `#d1fae5`   |
| Warning  | `#f59e0b`  | amber-500    | `#fef3c7`   |
| Danger   | `#f43f5e`  | rose-500     | `#ffe4e6`   |
| Info     | `#0ea5e9`  | sky-500      | `#e0f2fe`   |

### Dark mode

| Role          | Hex        | Tailwind     |
| ------------- | ---------- | ------------ |
| Primary       | `#818cf8`  | indigo-400 (lifted for contrast on dark) |
| Primary tint  | `#312e81`  | indigo-900   |
| Accent        | `#fbbf24`  | amber-400    |
| Bg            | `#0a0a0a`  | neutral-950  |
| Surface       | `#171717`  | neutral-900  |
| Surface alt   | `#262626`  | neutral-800  |
| Border        | `#262626`  | neutral-800  |
| Border strong | `#404040`  | neutral-700  |
| Text          | `#fafafa`  | neutral-50   |
| Text muted    | `#a3a3a3`  | neutral-400  |
| Text faint    | `#525252`  | neutral-600  |

Dark mode uses Tailwind's `class` strategy — `<html class="dark">` flips the
palette. Every primitive in `src/components/ui` must read both modes.

---

## 3. Typography

**Font:** Inter (Google Fonts), with system fallbacks. Loaded once in `index.html`.
We do NOT use Geist or any other typeface; consistency beats variety.

### Scale (font-size / line-height / weight)

| Token       | Size / line   | Weight | Use                                         |
| ----------- | ------------- | ------ | ------------------------------------------- |
| `display`   | 36 / 40       | 700    | Hero / marketing only (avoid in app)        |
| `h1`        | 30 / 36       | 600    | Page heading                                |
| `h2`        | 24 / 32       | 600    | Section heading                             |
| `h3`        | 20 / 28       | 600    | Card heading                                |
| `h4`        | 18 / 24       | 600    | Sub-card heading                            |
| `body-lg`   | 16 / 24       | 500    | Lead paragraph                              |
| `body`      | 14 / 20       | 400    | Default                                     |
| `body-md`   | 14 / 20       | 500    | Default emphasized                          |
| `small`     | 13 / 18       | 400    | Secondary info                              |
| `caption`   | 12 / 16       | 500    | Labels, badges                              |
| `mono`      | 13 / 18       | 500    | Code, IDs, monospaced data (font-mono)      |

Tracking: `tracking-tight` (`-0.01em`) on h1–h3 for a slightly denser feel.

---

## 4. Spacing — strict 4 / 8 px grid

Every padding / margin / gap MUST come from this scale. No `p-[13px]`. Tailwind's
default spacing is already 4 px-based; stick to it.

| Token | px  | Tailwind | Use                                  |
| ----- | --- | -------- | ------------------------------------ |
| 0.5   | 2   | 0.5      | Hair-line gaps, icon offsets         |
| 1     | 4   | 1        | Tight inline gaps                    |
| 2     | 8   | 2        | Default control internal padding     |
| 3     | 12  | 3        | Form row gaps                        |
| 4     | 16  | 4        | Card section gaps                    |
| 5     | 20  | 5        | Stack between paragraphs             |
| 6     | 24  | 6        | Card padding default                 |
| 8     | 32  | 8        | Card padding spacious                |
| 10    | 40  | 10       | Section gap                          |
| 12    | 48  | 12       | Page gutter (mobile horizontal)      |
| 16    | 64  | 16       | Hero / empty-state vertical breathe  |

---

## 5. Border radius

| Token        | px  | Tailwind     | Use                                 |
| ------------ | --- | ------------ | ----------------------------------- |
| `radius-xs`  | 4   | rounded      | Badges, tags                        |
| `radius-sm`  | 6   | rounded-md   | Tight buttons, chips                |
| `radius-md`  | 8   | rounded-lg   | **Default**: buttons, inputs        |
| `radius-lg`  | 12  | rounded-xl   | Cards                               |
| `radius-xl`  | 16  | rounded-2xl  | Modals, hero cards                  |
| `radius-2xl` | 24  | rounded-3xl  | Auth cards (rare)                   |
| `radius-pill`| 999 | rounded-full | Pills, avatars                      |

**Default for buttons + inputs: 8 px (`rounded-lg`).** This is a deliberate choice
for a tighter, more professional feel than the playful 12-16 px common in consumer
SaaS.

---

## 6. Shadows — soft, layered

Tailwind's defaults are too harsh. Use these custom shadows defined in
`tailwind.config.js`:

| Token          | Use                                                   |
| -------------- | ----------------------------------------------------- |
| `shadow-xs`    | Hairline (inputs, secondary buttons)                  |
| `shadow-sm`    | Cards at rest                                         |
| `shadow-md`    | Hovered cards, dropdowns                              |
| `shadow-lg`    | Elevated cards, popovers                              |
| `shadow-xl`    | Modals                                                |
| `shadow-glow`  | Indigo halo on focused primary CTA (interactive only) |

Never stack shadows. Never use `shadow-2xl` (too heavy).

---

## 7. Iconography

- **Library:** Lucide React (`lucide-react`). Single source.
- **Sizes:** 16 px (inline / dense), 20 px (default in buttons + nav), 24 px
  (large / standalone).
- **Stroke:** Default 2 px. Reduce to 1.5 px only at 14 px or below.
- **Color:** `currentColor` always — icons inherit text color from the parent.
  Never set explicit color on the SVG.
- **No emoji as icons.** Ever.

---

## 8. Motion

Motion communicates causality (this changed because of what I did) — not
decoration. Most UI must feel instant.

### Tokens

| Duration | Use                                       |
| -------- | ----------------------------------------- |
| 100 ms   | Press feedback, focus rings               |
| 150 ms   | Hover transitions, color shifts (default) |
| 200 ms   | Modal / popover enter, page transitions   |
| 250 ms   | Toast slide-in                            |
| ≥ 400 ms | **Avoid.** Feels sluggish on modern HW    |

### Easing

`ease-out` (`cubic-bezier(0.16, 1, 0.3, 1)`) for entries; `ease-in` for exits.
Set as `--ease-standard` in CSS.

### Use Framer Motion for

- Modal / Dialog enter+exit
- Page transitions (when added)
- Toast in/out
- Item reorder (drag-and-drop, sort)

### Do NOT use motion for

- Color or background changes (CSS transition is enough)
- Hover states (CSS transition)
- Anything that fires on render without user intent

### Reduced motion

Always respect `prefers-reduced-motion: reduce`. Framer Motion's
`useReducedMotion()` hook short-circuits transitions.

---

## 9. Component patterns

### Buttons (`<Button>`)

| Variant        | Use                                                            |
| -------------- | -------------------------------------------------------------- |
| `primary`      | Single primary CTA per surface (e.g. "Save", "Add member")     |
| `secondary`    | Equal-weight alternates ("Cancel", filters)                    |
| `ghost`        | Tertiary actions; toolbar buttons                              |
| `destructive`  | Irreversible actions ("Delete"). Always confirm-modal first.   |

**Sizes:** `sm` (h-8, body-sm), `md` (h-10, body), `lg` (h-12, body-md). Default
`md`. **Mobile primary CTAs** must be `lg` for the 44 px floor.

`loading` state: button stays the same width, shows `<Loader2 />` spinner +
disables itself + sets `aria-busy`. Never unmount the button mid-action.

### Inputs

Default height `h-10` desktop, `h-12` mobile primary forms (auth, member create).
Focus ring: 4 px halo of `indigo-100` + 1 px `indigo-500` border. Error state:
`rose-500` border + small inline message below. **Labels are mandatory** — no
placeholder-as-label.

### Cards

- `rounded-xl` (12 px), `border border-stone-200`, `bg-white`, `shadow-sm` at rest
- Padding: `p-6` default, `p-8` for hero / empty states
- Header / Body / Footer slots use `<CardHeader>` / `<CardContent>` / `<CardFooter>`
- Never nest cards more than one level deep. If you feel the need, redesign.

### Tables

- Header row: `bg-stone-50`, `text-xs font-semibold uppercase tracking-wide text-neutral-600`
- Row dividers via border-bottom only — no zebra striping
- Sortable columns: chevron icon + `aria-sort`
- Empty state inside the table body, not below it
- Row hover `bg-stone-50`
- Mobile: tables collapse to stacked cards at `< 640px`. The `<Table>` primitive
  handles this via a `mobile="cards"` prop

### Empty states

Always include:

1. A `lucide` icon in a 48 × 48 tinted tile (matching surface)
2. A heading (h3, neutral-950)
3. One sentence of copy (body-sm, neutral-600, max 50 chars)
4. A primary CTA when there's a sensible "what to do next"

No illustrations until v2 — they bloat the bundle and rarely age well.

### Dialogs / Modals

- Built on `@radix-ui/react-dialog`
- `rounded-2xl` (16 px), `shadow-xl`, max width `max-w-lg` default
- Always ESC-to-close, click-outside-to-close. Override only for confirm-destruct
- Focus trap + return focus on close (Radix gives this for free)
- Animation: 200 ms fade + 8 px slide-up (Framer Motion or Radix `data-state`)

### Toasts

- Built on `@radix-ui/react-toast`
- Variants: `success` (emerald), `warning` (amber), `danger` (rose), `info` (sky),
  `default` (neutral)
- Top-right on desktop, bottom on mobile (anchor flips at the `sm` breakpoint)
- Auto-dismiss 4 s (errors 6 s); click to dismiss; pauses on hover
- One at a time visually; queue extras

### Tooltips

- Built on `@radix-ui/react-tooltip`
- 350 ms hover delay, `rounded-md`, `bg-neutral-900 text-white`, `text-xs`
- Use only for icon-only buttons or truncated text. Never for content the user
  needs.

### Loading

- **Skeletons** (`<Skeleton />`) for any block where shape is known: cards,
  tables, lists. Match the final shape exactly.
- **Spinners** only inside a button or for a control that's loading inline.
- **Never** a centered spinner taking up the whole screen.

### Confirmation modals

For destructive actions: open a Dialog, repeat the resource name in the body
(e.g. "Delete member Asha Patel?"), require explicit click on the destructive
variant button to confirm.

---

## 10. Layout — App shell

Every authenticated page lives inside `<AppShell>`. The shell composes:

- `<Sidebar>` — desktop primary navigation (lg+, hidden below)
- `<TopBar>` — sticky header with mobile hamburger, search, notifications, user menu
- `<MobileNav>` — slide-out drawer triggered from the hamburger (lg-)
- `<UserMenu>` — Radix dropdown anchored to the avatar in the top-right
- `<Outlet>` — page content area, centered, max-width 1200 px

Pages render only their content (PageHeader + sections). They don't know about the shell.

### Navigation source of truth

`src/components/layout/nav-config.tsx` exports a single `NAV_ITEMS` array. When you add a new module:

1. Register the route in this array (path, label, Lucide icon, optional `ship` step number).
2. Add the matching `<Route>` inside `<ProtectedAppShell>` in `src/App.tsx`.
3. Both `Sidebar` and `MobileNav` pick it up automatically — no extra wiring.

### Mobile (≤ 1023 px)

- No sidebar
- TopBar: 64 px tall — hamburger (left) · brand + wordmark · notifications · user menu
- Hamburger opens `<Sheet side="left">` covering 85 % of the viewport with the full nav list
- Tapping a nav item closes the drawer automatically
- Content gutter: `px-4` (16 px)

### Desktop (≥ 1024 px)

- Sidebar: 240 px fixed-width column on the left — logo + wordmark, nav list, version footer
- TopBar: 64 px — search bar (placeholder `Cmd-K`), notifications bell, theme toggle, user avatar
- Content max-width: `1200 px`, centered, gutter `px-6` to `px-8`
- Sidebar will gain collapse-to-icons in a later iteration if the nav list outgrows the column

### Page composition pattern

```tsx
export default function MembersPage() {
  return (
    <>
      <PageHeader
        title="Members"
        description="Track and manage your gym's members."
        actions={<Button>Add member</Button>}
      />
      <Card>
        {/* ...content... */}
      </Card>
    </>
  );
}
```

`<PageHeader>` (in `src/components/layout/PageHeader.tsx`) renders the h1 + description + actions row consistently across every page.

For pages that don't have data yet, use `<PageEmptyState>` inside a `<Card>` with a Lucide icon, a heading, one sentence of copy, and an optional CTA.

### Auth state

`<AuthProvider>` (in `src/hooks/useAuth.tsx`) mounts above the router. It fetches the Supabase session + profile + gym ONCE and shares the resolved `AuthState` (`loading | unauthenticated | authenticated`) via context. Every `useAuth()` call (ProtectedRoute, UserMenu, DashboardPage, SettingsPage, ...) reads the same value — no duplicate fetches, no per-consumer loading flicker.

---

## 11. Accessibility (WCAG AA, baseline)

- All interactive elements reachable + operable via keyboard (Tab / Enter / Space)
- Focus rings always visible — never `outline: none` without an alternative
- All form inputs have `<label htmlFor>` + `id`
- Live regions for toasts (`role="status"` for non-critical, `role="alert"` for errors)
- Color contrast ≥ 4.5:1 for body text, ≥ 3:1 for large text
- `aria-busy` on async-loading controls
- Respect `prefers-reduced-motion` and `prefers-color-scheme`

---

## 12. Don'ts

- ❌ Default shadcn appearance (we customize heavily)
- ❌ Emoji as functional icons (use Lucide)
- ❌ Background gradients on full pages (one tasteful brand gradient max, e.g. logo)
- ❌ Stock-template patterns (giant heroes, cookie-cutter pricing cards)
- ❌ Mid-screen full-page spinners
- ❌ Random padding values outside the spacing scale
- ❌ Multiple primary CTAs on one surface
- ❌ Tooltip-as-instruction (if it's necessary info, surface it inline)
- ❌ More than two font weights on a single screen (we use 400, 500, 600 — that's it)
- ❌ Custom font stacks per page
- ❌ Hex colors hard-coded in components — always reference the Tailwind theme

---

## 13. Where things live

```
src/
  styles/
    theme.ts              # design tokens exported for runtime use (rare)
  lib/
    cn.ts                 # className merger (clsx + tailwind-merge)
  components/
    ui/                   # primitives — Button, Card, Dialog, etc.
    Logo.tsx              # brand mark
  pages/
    StyleGuidePage.tsx    # showcase route at /style-guide
docs/
  DESIGN.md               # this file
```

`tailwind.config.js` carries the theme extensions (colors, font family, shadows,
border radius). `src/index.css` declares the CSS custom properties for both
light and dark modes.

---

## 14. Extending this

When you need a new component, primitive, or token:

1. **Check first** that it doesn't already exist in `src/components/ui`
2. **Build it as a primitive** if it'll be reused — never re-derive variants in pages
3. **Match the existing API style** (variant / size props, `className` passthrough,
   forwardRef where it could be the target of focus/scroll)
4. **Document it here** in section 9 in the same PR
5. **Showcase it on `/style-guide`** so reviewers can see it in isolation

If you're tempted to reach for a new external library: stop and ask. The
dependency budget is intentionally tight.
