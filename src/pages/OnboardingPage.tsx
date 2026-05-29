// First-run onboarding wizard host (Step 13.7 — wizard complete).
//
// 13.3 shipped a chrome-free placeholder; 13.4 added the real 4-step wizard
// shell with Step 1 (gym name confirm); 13.5 lights up Step 2 (owner WhatsApp
// number — unlocks the Daily Summary cron); 13.6 lights up Step 3 (seed the
// curated STARTER_PLANS so the Plans page isn't empty after onboarding);
// 13.7 lights up Step 4 (Finish — wires markGymOnboarded → refreshAuth →
// navigate('/dashboard'), so a wizard started at step 1 can legitimately
// complete without the `?debug=1` escape hatch).
//
// Behaviour worth preserving as later sub-steps land:
//
//   * Wrapped in <ProtectedRoute> but rendered OUTSIDE <AppShell> per Step
//     13.1 decision D3 (full-screen, no sidebar / topbar).
//   * Post-completion guard: once gym.onboarded_at is set, visiting
//     /onboarding bounces to /dashboard. The wizard is one-shot, not a
//     re-runnable setup page.
//   * The debug-Skip CTA is gated behind `?debug=1`; without the flag the
//     wizard offers no early-exit so QA / users can't accidentally bypass.
//   * Completion flow: markGymOnboarded → useRefreshAuth → navigate('/dashboard').
//     Both Skip (debug) and Finish (Step 4) run through the shared
//     `completeOnboarding` helper so the sequence stays in one place.
//     The refresh is load-bearing -- without it, ProtectedRoute would still
//     see needsOnboarding=true on the next render and bounce right back here.
//   * Step transitions do NOT persist across refresh by design -- v1 keeps
//     the state machine in local component state. If a wizard refresh ever
//     becomes a real risk (long fill, slow network), promote to URL state.

import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, useRefreshAuth } from '../hooks/useAuth';
import { useOnboardingStatus } from '../hooks/useOnboardingStatus';
import {
  GYM_NAME_MAX_LENGTH,
  markGymOnboarded,
  updateGymName,
  updateOwnerPhone,
} from '../lib/gym';
import { PLACEHOLDER_OWNER_PHONE } from '../lib/dailySummary/resolveOwnerRecipient';
import { STARTER_PLANS, createStarterPlans } from '../lib/plans';
import { formatCurrency } from '../utils/formatters';
import Logo from '../components/Logo';
import { Button, Input, useToast } from '../components/ui';

type StepId = 1 | 2 | 3 | 4;
const TOTAL_STEPS = 4 as const;

// Titles for the step header. Kept short + neutral so the body copy in each
// step does the heavy lifting.
const STEP_TITLES: Record<StepId, string> = {
  1: 'Confirm your gym',
  2: 'Owner contact',
  3: 'Add a starter plan',
  4: "You're all set",
};

export default function OnboardingPage() {
  const auth = useAuth();
  const { needsOnboarding } = useOnboardingStatus();
  const refreshAuth = useRefreshAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const isDebug = searchParams.get('debug') === '1';

  const [step, setStep] = useState<StepId>(1);
  const [skipping, setSkipping] = useState(false);
  const [finishing, setFinishing] = useState(false);

  // ProtectedRoute handles loading + unauthenticated before we render. Once
  // we're here, auth must be 'authenticated' -- the type guard is just for
  // TS narrowing on the captured gym below.
  if (auth.status !== 'authenticated') return null;

  // Wizard already finished -- bounce to dashboard. Guard fires both on
  // direct navigation after onboarding and on the post-Skip refresh.
  if (!needsOnboarding) return <Navigate to="/dashboard" replace />;

  const gym = auth.gym;

  // Single source of truth for "wizard is done". Both the debug Skip CTA and
  // the Step 4 Finish button run the same markGymOnboarded → refreshAuth →
  // navigate sequence; the only differences are which loading flag to flip
  // and which toast title to use on failure. We deliberately don't reset
  // `setLoading(false)` on success — the component unmounts on navigate.
  async function completeOnboarding(
    setLoading: (loading: boolean) => void,
    errorTitle: string,
  ): Promise<void> {
    setLoading(true);
    const result = await markGymOnboarded(gym.id);
    if (!result.ok) {
      setLoading(false);
      toast({
        variant: 'danger',
        title: errorTitle,
        description: result.error.message,
      });
      return;
    }
    await refreshAuth();
    navigate('/dashboard', { replace: true });
  }

  function handleSkip() {
    return completeOnboarding(setSkipping, "Couldn't skip setup");
  }

  function handleFinish() {
    return completeOnboarding(setFinishing, "Couldn't finish setup");
  }

  function goBack() {
    if (step > 1) setStep((step - 1) as StepId);
  }

  function advance() {
    if (step < TOTAL_STEPS) setStep((step + 1) as StepId);
  }

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-neutral-950">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col md:flex-row">
        {/* Brand panel — echoes the logo gradient per the UI polish bar. */}
        <aside
          className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-indigo-400 via-indigo-600 to-indigo-800 p-10 text-white md:flex md:w-2/5"
          aria-hidden="true"
        >
          <div className="flex items-center gap-3">
            <Logo className="h-10 w-10" />
            <span className="text-lg font-semibold tracking-tight">MemberMitra</span>
          </div>
          <div className="relative z-10">
            <p className="text-2xl font-semibold leading-tight tracking-tight">
              Let's get your gym set up.
            </p>
            <p className="mt-2 text-sm text-indigo-100">
              A few quick steps and you'll be ready to chase fewer renewals.
            </p>
          </div>
          {/* Decorative gradient orb — picks up the saffron accent without
              shouting. Pure decoration; aria-hidden on the parent. */}
          <div className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-amber-300/30 blur-3xl" />
        </aside>

        <main className="flex flex-1 items-center justify-center px-4 py-10 md:px-10">
          <div className="w-full max-w-xl">
            <div className="md:hidden mb-6 flex items-center gap-3">
              <Logo className="h-9 w-9" />
              <span className="text-base font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                MemberMitra
              </span>
            </div>

            <div className="rounded-2xl bg-white p-6 shadow-lg dark:bg-neutral-900 md:p-8">
              <header className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                  Step {step} of {TOTAL_STEPS}
                </p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                  {STEP_TITLES[step]}
                </h1>
              </header>

              {step === 1 ? (
                <Step1ConfirmGym
                  initialName={gym.name}
                  gymId={gym.id}
                  onAdvance={advance}
                  refreshAuth={refreshAuth}
                />
              ) : step === 2 ? (
                <Step2OwnerContact
                  initialPhone={gym.owner_phone}
                  gymId={gym.id}
                  onBack={goBack}
                  onAdvance={advance}
                  refreshAuth={refreshAuth}
                />
              ) : step === 3 ? (
                <Step3StarterPlans
                  gymId={gym.id}
                  currency={gym.currency}
                  onBack={goBack}
                  onAdvance={advance}
                />
              ) : (
                <Step4Finish
                  onBack={goBack}
                  onFinish={handleFinish}
                  finishing={finishing}
                />
              )}

              {isDebug && (
                <div className="mt-6 border-t border-stone-200 pt-4 dark:border-neutral-800">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleSkip}
                    loading={skipping}
                    data-testid="onboarding-skip"
                  >
                    Skip setup (debug)
                  </Button>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

type Step1Props = {
  initialName: string;
  gymId: string;
  onAdvance: () => void;
  refreshAuth: () => Promise<void>;
};

function Step1ConfirmGym({ initialName, gymId, onAdvance, refreshAuth }: Step1Props) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Gym name is required.');
      return;
    }
    if (trimmed.length > GYM_NAME_MAX_LENGTH) {
      setError(`Gym name must be ${GYM_NAME_MAX_LENGTH} characters or fewer.`);
      return;
    }
    setError(null);

    // Skip the round-trip when the input is unchanged from the cached gym.
    // The wizard's job is to confirm, not force-write; saving identical
    // values would just burn an RLS round-trip and an auth refresh.
    if (trimmed === initialName) {
      onAdvance();
      return;
    }

    setSubmitting(true);
    const result = await updateGymName(gymId, trimmed);
    if (!result.ok) {
      setSubmitting(false);
      setError(result.error.message);
      return;
    }
    // Keep the cached <AuthProvider> row in sync so subsequent steps and
    // the topbar (post-wizard) read the new name without a full reload.
    await refreshAuth();
    setSubmitting(false);
    onAdvance();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        We pulled this from your signup. Tweak it if you want it displayed
        differently inside the dashboard and on receipts.
      </p>

      <div className="space-y-1.5">
        <label
          htmlFor="onboarding-gym-name"
          className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400"
        >
          Gym name
        </label>
        <Input
          id="onboarding-gym-name"
          name="gym_name"
          type="text"
          autoComplete="organization"
          maxLength={GYM_NAME_MAX_LENGTH}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={Boolean(error)}
          disabled={submitting}
          aria-describedby={error ? 'onboarding-gym-name-error' : undefined}
        />
        {error && (
          <p
            id="onboarding-gym-name-error"
            role="alert"
            className="text-sm text-rose-600 dark:text-rose-400"
          >
            {error}
          </p>
        )}
      </div>

      <div className="flex justify-between gap-3 pt-2">
        <Button type="button" variant="secondary" disabled>
          Back
        </Button>
        <Button type="submit" loading={submitting}>
          Continue
        </Button>
      </div>
    </form>
  );
}

type Step2Props = {
  initialPhone: string;
  gymId: string;
  onBack: () => void;
  onAdvance: () => void;
  refreshAuth: () => Promise<void>;
};

function Step2OwnerContact({
  initialPhone,
  gymId,
  onBack,
  onAdvance,
  refreshAuth,
}: Step2Props) {
  // Pre-fill empty when the column still carries the placeholder default --
  // mirrors OwnerPhoneCard so the owner never has to clear the sentinel
  // (+910000000000) before typing a real number.
  const initialInputValue =
    initialPhone === PLACEHOLDER_OWNER_PHONE ? '' : initialPhone;

  const [value, setValue] = useState(initialInputValue);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = value.trim();
    setError(null);

    // Same confirm-not-write equality check as Step 1: when the input
    // matches the pre-fill (including the empty placeholder case) we
    // advance without burning an RLS round-trip + refreshAuth cycle.
    if (trimmed === initialInputValue) {
      onAdvance();
      return;
    }

    setSubmitting(true);
    const result = await updateOwnerPhone(gymId, trimmed);
    if (!result.ok) {
      setSubmitting(false);
      setError(result.error.message);
      return;
    }
    await refreshAuth();
    setSubmitting(false);
    onAdvance();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        We'll send your end-of-day summary here. Include the country code; a
        bare 10-digit number is treated as Indian (+91).
      </p>

      <div className="space-y-1.5">
        <label
          htmlFor="onboarding-owner-phone"
          className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400"
        >
          Owner WhatsApp
        </label>
        <Input
          id="onboarding-owner-phone"
          name="owner_phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+91 98765 43210"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          error={Boolean(error)}
          disabled={submitting}
          aria-describedby={error ? 'onboarding-owner-phone-error' : undefined}
        />
        {error && (
          <p
            id="onboarding-owner-phone-error"
            role="alert"
            className="text-sm text-rose-600 dark:text-rose-400"
          >
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-between gap-3 pt-2">
        <Button type="button" variant="secondary" onClick={onBack} disabled={submitting}>
          Back
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onAdvance}
            disabled={submitting}
          >
            Skip this step
          </Button>
          <Button type="submit" loading={submitting}>
            Continue
          </Button>
        </div>
      </div>
    </form>
  );
}

type Step3Props = {
  gymId: string;
  currency: string;
  onBack: () => void;
  onAdvance: () => void;
};

function Step3StarterPlans({ gymId, currency, onBack, onAdvance }: Step3Props) {
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleAddStarters() {
    setError(null);
    setSubmitting(true);
    const result = await createStarterPlans(gymId);
    if (!result.ok) {
      setSubmitting(false);
      setError(result.error.message);
      return;
    }
    // No refreshAuth: plans live in the Plans page query, not in auth state.
    setSubmitting(false);
    onAdvance();
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        We'll add three starter plans so you can begin enrolling members
        right away. Prices are placeholders — edit them anytime from the
        Plans page.
      </p>

      <ul className="space-y-2">
        {STARTER_PLANS.map((plan) => (
          <li
            key={plan.name}
            className="flex items-center justify-between rounded-lg border border-stone-200 bg-stone-50 px-4 py-3 text-sm dark:border-neutral-800 dark:bg-neutral-900/40"
          >
            <div>
              <p className="font-medium text-neutral-900 dark:text-neutral-50">
                {plan.name}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {plan.durationDays} days
              </p>
            </div>
            <p className="font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
              {formatCurrency(plan.price, currency)}
            </p>
          </li>
        ))}
      </ul>

      {error && (
        <p
          id="onboarding-starter-plans-error"
          role="alert"
          className="text-sm text-rose-600 dark:text-rose-400"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-between gap-3 pt-2">
        <Button
          type="button"
          variant="secondary"
          onClick={onBack}
          disabled={submitting}
        >
          Back
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onAdvance}
            disabled={submitting}
          >
            Skip this step
          </Button>
          <Button type="button" onClick={handleAddStarters} loading={submitting}>
            Add starter plans
          </Button>
        </div>
      </div>
    </div>
  );
}

type Step4Props = {
  onBack: () => void;
  onFinish: () => Promise<void>;
  finishing: boolean;
};

// Final step. No form to validate, no DB write owned by the step itself --
// the parent's completeOnboarding closure handles markGymOnboarded /
// refreshAuth / navigate so the same sequence powers the debug Skip CTA.
function Step4Finish({ onBack, onFinish, finishing }: Step4Props) {
  return (
    <div className="space-y-5">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Your gym is ready. We'll start chasing renewals for you — head to your
        dashboard to add your first member.
      </p>
      <div className="flex flex-wrap justify-between gap-3 pt-2">
        <Button type="button" variant="secondary" onClick={onBack} disabled={finishing}>
          Back
        </Button>
        <Button type="button" onClick={onFinish} loading={finishing}>
          Finish &amp; go to dashboard
        </Button>
      </div>
    </div>
  );
}
