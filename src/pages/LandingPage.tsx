// Marketing landing page rendered at `/` for unauthenticated visitors.
// Step 15.1 of the build order (CLAUDE.md §12) -- replaces the old
// straight-to-/login redirect so the first thing a prospective gym
// owner sees is the product pitch, not a login form.
//
// Why a single dense scroll instead of a multi-route marketing site:
//
//   * V1 audience is gym owners arriving via WhatsApp / Instagram links
//     from referrals. They want "what is this + how does it help me" in
//     one screen, not a five-page funnel. A long scroll respects that
//     mobile-first browse pattern.
//   * Keeps the marketing surface in the main bundle (already <200 KB
//     gz per CLAUDE.md §9 -- the landing adds only static markup +
//     copy, no recharts / xlsx / Razorpay deps).
//   * Mirrors the wizard's brand-panel + content-panel rhythm so the
//     visual identity stays consistent from first impression to
//     post-signup onboarding.
//
// Authentication funnel:
//
//   * Header CTAs: "Sign in" (subtle) + "Get started free" (primary).
//   * Below-the-fold CTA repeated at the close so a long-scrolling
//     visitor doesn't have to scroll back to convert.
//   * RootIndex (src/App.tsx) bypasses this page entirely for
//     authenticated users and sends them to /dashboard.

import { Link } from 'react-router-dom';
import {
  Bell,
  CreditCard,
  IndianRupee,
  MessageCircle,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Logo from '../components/Logo';
import { Button } from '../components/ui';
import { ThemeToggle } from '../components/ui';

type Feature = {
  icon: LucideIcon;
  title: string;
  body: string;
};

const FEATURES: ReadonlyArray<Feature> = [
  {
    icon: Bell,
    title: 'Reminders that send themselves',
    body:
      "Daily cron sweeps every gym's expiring memberships and fires WhatsApp nudges the morning they're due. No spreadsheet, no chasing.",
  },
  {
    icon: IndianRupee,
    title: 'Razorpay links in one tap',
    body:
      'Generate a payment link from any member row and the WhatsApp message goes out with it. The webhook flips the row to paid and extends the membership atomically.',
  },
  {
    icon: CreditCard,
    title: 'Offline cash, still digital',
    body:
      "When a member pays at the counter, mark it as cash and a WhatsApp receipt goes out automatically. The expiry advances the same day -- no double-entry into a separate book.",
  },
  {
    icon: MessageCircle,
    title: 'Owner daily summary',
    body:
      'Every evening, you get a single WhatsApp recap: new joins, payments collected, who is overdue. Built so you can close the day in under a minute.',
  },
  {
    icon: Smartphone,
    title: 'Installs on your phone',
    body:
      "Add to home screen on Android or iOS -- it's a Progressive Web App. No store reviews, no updates to chase, works offline for read-only views.",
  },
  {
    icon: ShieldCheck,
    title: 'Tenant-isolated by design',
    body:
      'Every row carries your gym_id and Postgres Row-Level Security keeps it that way. Other gyms cannot read or write your members, plans, or payments.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-stone-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-50">
      <Header />
      <Hero />
      <Features />
      <ClosingCta />
      <Footer />
    </div>
  );
}

function Header() {
  return (
    <header className="border-b border-stone-200 bg-white/80 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/80">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2" aria-label="MemberMitra home">
          <Logo className="h-8 w-8" />
          <span className="text-base font-semibold tracking-tight">MemberMitra</span>
        </Link>
        <nav className="flex items-center gap-2">
          <ThemeToggle />
          <Button variant="ghost" asChild>
            <Link to="/login">Sign in</Link>
          </Button>
          <Button asChild>
            <Link to="/signup">Get started free</Link>
          </Button>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      {/* Decorative gradient orb, picks up the brand indigo + saffron
          accent from DESIGN.md without competing with the copy. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 h-[34rem] w-[34rem] -translate-x-1/2 rounded-full bg-gradient-to-br from-indigo-200/60 via-indigo-100/40 to-amber-100/30 blur-3xl dark:from-indigo-900/40 dark:via-indigo-950/30 dark:to-amber-950/20"
      />
      <div className="relative mx-auto max-w-6xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pt-24">
        <div className="mx-auto mb-6 inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-white/60 px-3 py-1 text-xs font-medium text-indigo-700 backdrop-blur dark:border-indigo-900 dark:bg-neutral-900/60 dark:text-indigo-300">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />
          Made in India for Indian gyms
        </div>
        <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Membership reminders, payments, and receipts —{' '}
          <span className="bg-gradient-to-r from-indigo-500 to-amber-500 bg-clip-text text-transparent">
            on autopilot.
          </span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-neutral-600 dark:text-neutral-400 sm:text-lg">
          MemberMitra chases renewals on WhatsApp, generates Razorpay links,
          and books cash receipts — so you can run the gym instead of running
          the spreadsheet.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" asChild>
            <Link to="/signup">Get started free</Link>
          </Button>
          <Button variant="secondary" size="lg" asChild>
            <Link to="/login">I already have an account</Link>
          </Button>
        </div>
        <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-500">
          Free for your first gym. No credit card to start.
        </p>
      </div>
    </section>
  );
}

function Features() {
  return (
    <section
      id="features"
      className="border-t border-stone-200 bg-white py-20 dark:border-neutral-800 dark:bg-neutral-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600 dark:text-indigo-400">
            What you get on day one
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Every fiddly thing about running a gym, automated.
          </h2>
        </div>
        <ul
          role="list"
          className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3"
        >
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <li
              key={title}
              className="rounded-xl border border-stone-200 bg-stone-50/60 p-6 transition-shadow hover:shadow-md dark:border-neutral-800 dark:bg-neutral-900/40"
            >
              <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-sm shadow-indigo-500/30">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold tracking-tight">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
                {body}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ClosingCta() {
  return (
    <section className="border-t border-stone-200 bg-gradient-to-br from-indigo-600 via-indigo-700 to-indigo-900 py-16 text-white dark:border-neutral-800">
      <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Stop chasing renewals.
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-indigo-100">
          Sign up, add your members in bulk, and your gym starts reminding
          itself today.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Button
            size="lg"
            asChild
            className="bg-white text-indigo-700 shadow-sm shadow-indigo-900/30 hover:bg-stone-50"
          >
            <Link to="/signup">Get started free</Link>
          </Button>
          <Button
            size="lg"
            variant="ghost"
            asChild
            className="text-white hover:bg-white/10"
          >
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-stone-200 bg-white py-8 dark:border-neutral-800 dark:bg-neutral-950">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-xs text-neutral-500 sm:flex-row sm:px-6 dark:text-neutral-500">
        <p>© {new Date().getFullYear()} MemberMitra. Built in India.</p>
        <nav className="flex gap-4">
          <Link to="/login" className="hover:text-neutral-900 dark:hover:text-neutral-200">
            Sign in
          </Link>
          <Link to="/signup" className="hover:text-neutral-900 dark:hover:text-neutral-200">
            Get started
          </Link>
        </nav>
      </div>
    </footer>
  );
}
