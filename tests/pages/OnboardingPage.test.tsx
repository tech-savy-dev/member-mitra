import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { OnboardingStatus } from '../../src/hooks/useOnboardingStatus';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  useOnboardingStatus: vi.fn<() => OnboardingStatus>(),
  refreshAuth: vi.fn(),
  markGymOnboarded: vi.fn(),
  updateGymName: vi.fn(),
  updateOwnerPhone: vi.fn(),
  createStarterPlans: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: mocks.useAuth,
  useRefreshAuth: () => mocks.refreshAuth,
}));

vi.mock('../../src/hooks/useOnboardingStatus', () => ({
  useOnboardingStatus: mocks.useOnboardingStatus,
}));

vi.mock('../../src/lib/gym', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/gym')>(
    '../../src/lib/gym',
  );
  return {
    ...actual,
    markGymOnboarded: mocks.markGymOnboarded,
    updateGymName: mocks.updateGymName,
    updateOwnerPhone: mocks.updateOwnerPhone,
  };
});

vi.mock('../../src/lib/plans', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/plans')>(
    '../../src/lib/plans',
  );
  return {
    ...actual,
    createStarterPlans: mocks.createStarterPlans,
  };
});

vi.mock('../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../src/components/ui')>(
    '../../src/components/ui',
  );
  return {
    ...actual,
    useToast: () => ({ toast: mocks.toast }),
  };
});

import OnboardingPage from '../../src/pages/OnboardingPage';
import { PLACEHOLDER_OWNER_PHONE } from '../../src/lib/dailySummary/resolveOwnerRecipient';

function authedState(
  overrides: Partial<{ name: string; owner_phone: string }> = {},
): AuthState {
  return {
    status: 'authenticated',
    user: { id: 'u1' } as User,
    profile: {
      id: 'u1',
      gym_id: 'g-1',
      full_name: 'Alice',
      role: 'owner',
      created_at: '',
    },
    gym: {
      id: 'g-1',
      name: overrides.name ?? 'Iron Temple',
      owner_email: 'a@b',
      owner_phone: overrides.owner_phone ?? '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '',
      onboarded_at: null,
    },
  } as AuthState;
}

function renderPage(initialPath: string = '/onboarding') {
  return render(
    <MemoryRouter
      initialEntries={[initialPath]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/dashboard" element={<div>DASHBOARD_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.useAuth.mockReset();
  mocks.useOnboardingStatus.mockReset();
  mocks.refreshAuth.mockReset();
  mocks.refreshAuth.mockResolvedValue(undefined);
  mocks.markGymOnboarded.mockReset();
  mocks.updateGymName.mockReset();
  mocks.updateOwnerPhone.mockReset();
  mocks.createStarterPlans.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─── wizard shell guards ───────────────────────────────────────────────────

describe('OnboardingPage — guards', () => {
  it('redirects to /dashboard if the gym is already onboarded (one-shot guard)', () => {
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: false });

    renderPage();

    expect(screen.getByText('DASHBOARD_PAGE')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /confirm your gym/i }),
    ).not.toBeInTheDocument();
  });

  it('renders nothing while unauthenticated (defensive — ProtectedRoute guards first)', () => {
    mocks.useAuth.mockReturnValue({ status: 'unauthenticated' });
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: false });

    const { container } = renderPage();

    expect(container.firstChild).toBeNull();
  });
});

// ─── step 1 — gym name confirm ─────────────────────────────────────────────

describe('OnboardingPage — Step 1 (Confirm your gym)', () => {
  it('shows the step indicator + heading + pre-filled gym name input', () => {
    mocks.useAuth.mockReturnValue(authedState({ name: 'Iron Temple' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();

    expect(screen.getByText(/step 1 of 4/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /confirm your gym/i }),
    ).toBeInTheDocument();
    const input = screen.getByLabelText(/gym name/i) as HTMLInputElement;
    expect(input.value).toBe('Iron Temple');
  });

  it('disables Back on step 1', () => {
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();

    expect(screen.getByRole('button', { name: /^back$/i })).toBeDisabled();
  });

  it('advances to step 2 without a DB call when the name is unchanged', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ name: 'Iron Temple' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();

    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => {
      expect(screen.getByText(/step 2 of 4/i)).toBeInTheDocument();
    });
    expect(mocks.updateGymName).not.toHaveBeenCalled();
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
  });

  it('calls updateGymName + refreshAuth and advances when the name is edited', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ name: 'Iron Temple' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.updateGymName.mockResolvedValue({
      ok: true,
      data: { id: 'g-1', name: 'Iron Temple Pune' },
    });

    renderPage();

    const input = screen.getByLabelText(/gym name/i);
    await user.clear(input);
    await user.type(input, 'Iron Temple Pune');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() =>
      expect(mocks.updateGymName).toHaveBeenCalledWith('g-1', 'Iron Temple Pune'),
    );
    await waitFor(() => expect(mocks.refreshAuth).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText(/step 2 of 4/i)).toBeInTheDocument(),
    );
  });

  it('trims surrounding whitespace before checking equality and before saving', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ name: 'Iron Temple' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();

    const input = screen.getByLabelText(/gym name/i);
    await user.clear(input);
    await user.type(input, '  Iron Temple  ');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    // Trimmed string equals the cached name → no round-trip, advance straight.
    await waitFor(() =>
      expect(screen.getByText(/step 2 of 4/i)).toBeInTheDocument(),
    );
    expect(mocks.updateGymName).not.toHaveBeenCalled();
  });

  it('blocks advancement and surfaces an inline error when the name is empty', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ name: 'Iron Temple' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();

    const input = screen.getByLabelText(/gym name/i);
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/gym name is required/i);
    expect(mocks.updateGymName).not.toHaveBeenCalled();
    expect(screen.queryByText(/step 2 of 4/i)).not.toBeInTheDocument();
  });

  it('surfaces updateGymName errors inline and stays on step 1', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ name: 'Iron Temple' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.updateGymName.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Network unavailable' },
    });

    renderPage();

    const input = screen.getByLabelText(/gym name/i);
    await user.clear(input);
    await user.type(input, 'Iron Temple Pune');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/network unavailable/i);
    });
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
    expect(screen.queryByText(/step 2 of 4/i)).not.toBeInTheDocument();
    // Continue button is re-enabled so the user can retry.
    expect(screen.getByRole('button', { name: /continue/i })).not.toBeDisabled();
  });
});

// ─── step 2 — owner contact ────────────────────────────────────────────────

async function advanceToStep2(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^continue$/i }));
  await waitFor(() =>
    expect(screen.getByText(/step 2 of 4/i)).toBeInTheDocument(),
  );
}

describe('OnboardingPage — Step 2 (Owner contact)', () => {
  it('pre-fills the phone input with gym.owner_phone when set', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ owner_phone: '+919820014523' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep2(user);

    const input = screen.getByLabelText(/owner whatsapp/i) as HTMLInputElement;
    expect(input.value).toBe('+919820014523');
  });

  it('leaves the phone input empty when owner_phone is the placeholder sentinel', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(
      authedState({ owner_phone: PLACEHOLDER_OWNER_PHONE }),
    );
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep2(user);

    const input = screen.getByLabelText(/owner whatsapp/i) as HTMLInputElement;
    expect(input.value).toBe('');
  });

  it('Back returns to step 1', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep2(user);

    await user.click(screen.getByRole('button', { name: /^back$/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 1 of 4/i)).toBeInTheDocument(),
    );
  });

  it('advances to step 3 without a DB call when the phone is unchanged', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ owner_phone: '+919820014523' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep2(user);

    await user.click(screen.getByRole('button', { name: /^continue$/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 3 of 4/i)).toBeInTheDocument(),
    );
    expect(mocks.updateOwnerPhone).not.toHaveBeenCalled();
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
  });

  it('advances without DB call when the placeholder pre-fill is left empty (Continue acts as Skip)', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(
      authedState({ owner_phone: PLACEHOLDER_OWNER_PHONE }),
    );
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep2(user);

    await user.click(screen.getByRole('button', { name: /^continue$/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 3 of 4/i)).toBeInTheDocument(),
    );
    expect(mocks.updateOwnerPhone).not.toHaveBeenCalled();
  });

  it('calls updateOwnerPhone + refreshAuth and advances when the phone is edited', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(
      authedState({ owner_phone: PLACEHOLDER_OWNER_PHONE }),
    );
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.updateOwnerPhone.mockResolvedValue({
      ok: true,
      data: { id: 'g-1', owner_phone: '+919999988888' },
    });

    renderPage();
    await advanceToStep2(user);

    const input = screen.getByLabelText(/owner whatsapp/i);
    await user.type(input, '9999988888');
    await user.click(screen.getByRole('button', { name: /^continue$/i }));

    await waitFor(() =>
      expect(mocks.updateOwnerPhone).toHaveBeenCalledWith('g-1', '9999988888'),
    );
    await waitFor(() => expect(mocks.refreshAuth).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText(/step 3 of 4/i)).toBeInTheDocument(),
    );
  });

  it('surfaces an invalid_phone error inline and stays on step 2', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(
      authedState({ owner_phone: PLACEHOLDER_OWNER_PHONE }),
    );
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.updateOwnerPhone.mockResolvedValue({
      ok: false,
      error: {
        code: 'invalid_phone',
        message:
          'Phone must be a valid international number (e.g. +91 98765 43210).',
      },
    });

    renderPage();
    await advanceToStep2(user);

    const input = screen.getByLabelText(/owner whatsapp/i);
    await user.type(input, 'bogus');
    await user.click(screen.getByRole('button', { name: /^continue$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /valid international number/i,
      );
    });
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
    expect(screen.queryByText(/step 3 of 4/i)).not.toBeInTheDocument();
  });

  it('surfaces a network error inline and stays on step 2', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(
      authedState({ owner_phone: PLACEHOLDER_OWNER_PHONE }),
    );
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.updateOwnerPhone.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Network unavailable' },
    });

    renderPage();
    await advanceToStep2(user);

    const input = screen.getByLabelText(/owner whatsapp/i);
    await user.type(input, '9999988888');
    await user.click(screen.getByRole('button', { name: /^continue$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/network unavailable/i);
    });
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
    expect(screen.queryByText(/step 3 of 4/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^continue$/i }),
    ).not.toBeDisabled();
  });

  it('Skip this step advances to step 3 without calling updateOwnerPhone', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState({ owner_phone: '+919820014523' }));
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep2(user);

    await user.click(screen.getByRole('button', { name: /skip this step/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 3 of 4/i)).toBeInTheDocument(),
    );
    expect(mocks.updateOwnerPhone).not.toHaveBeenCalled();
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
  });
});

// ─── step 3 — starter plans ────────────────────────────────────────────────

async function advanceToStep3(user: ReturnType<typeof userEvent.setup>) {
  // Step 1 -> Step 2 (Continue with unchanged name).
  await user.click(screen.getByRole('button', { name: /^continue$/i }));
  await waitFor(() =>
    expect(screen.getByText(/step 2 of 4/i)).toBeInTheDocument(),
  );
  // Step 2 -> Step 3 (Continue with unchanged phone — no DB call).
  await user.click(screen.getByRole('button', { name: /^continue$/i }));
  await waitFor(() =>
    expect(screen.getByText(/step 3 of 4/i)).toBeInTheDocument(),
  );
}

describe('OnboardingPage — Step 3 (Add a starter plan)', () => {
  it('shows the step heading and the curated starter plan list with formatted prices', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep3(user);

    expect(
      screen.getByRole('heading', { name: /add a starter plan/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Monthly$/)).toBeInTheDocument();
    expect(screen.getByText(/^Quarterly$/)).toBeInTheDocument();
    expect(screen.getByText(/^Yearly$/)).toBeInTheDocument();
    // formatCurrency renders ₹1,500 / ₹4,000 / ₹14,000 in INR locale.
    expect(screen.getByText(/₹\s?1,500/)).toBeInTheDocument();
    expect(screen.getByText(/₹\s?4,000/)).toBeInTheDocument();
    expect(screen.getByText(/₹\s?14,000/)).toBeInTheDocument();
  });

  it('Back returns to step 2', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep3(user);

    await user.click(screen.getByRole('button', { name: /^back$/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 2 of 4/i)).toBeInTheDocument(),
    );
  });

  it('Add starter plans calls createStarterPlans + advances on success', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.createStarterPlans.mockResolvedValue({ ok: true, data: [] });

    renderPage();
    await advanceToStep3(user);

    await user.click(screen.getByRole('button', { name: /add starter plans/i }));

    await waitFor(() =>
      expect(mocks.createStarterPlans).toHaveBeenCalledWith('g-1'),
    );
    await waitFor(() =>
      expect(screen.getByText(/step 4 of 4/i)).toBeInTheDocument(),
    );
    // No refreshAuth: plans aren't part of cached auth state.
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
  });

  it('surfaces createStarterPlans error inline and stays on step 3', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.createStarterPlans.mockResolvedValue({
      ok: false,
      error: {
        code: 'name_already_used',
        message: 'A plan with this name already exists for your gym.',
      },
    });

    renderPage();
    await advanceToStep3(user);

    await user.click(screen.getByRole('button', { name: /add starter plans/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /a plan with this name already exists/i,
      );
    });
    expect(screen.queryByText(/step 4 of 4/i)).not.toBeInTheDocument();
    // CTA is re-enabled so the user can retry (e.g. after deleting a dupe).
    expect(
      screen.getByRole('button', { name: /add starter plans/i }),
    ).not.toBeDisabled();
  });

  it('surfaces a network error inline and stays on step 3', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.createStarterPlans.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Network unavailable' },
    });

    renderPage();
    await advanceToStep3(user);

    await user.click(screen.getByRole('button', { name: /add starter plans/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/network unavailable/i);
    });
    expect(screen.queryByText(/step 4 of 4/i)).not.toBeInTheDocument();
  });

  it('Skip this step advances to step 4 without calling createStarterPlans', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep3(user);

    await user.click(screen.getByRole('button', { name: /skip this step/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 4 of 4/i)).toBeInTheDocument(),
    );
    expect(mocks.createStarterPlans).not.toHaveBeenCalled();
  });
});

// ─── step 4 — finish ───────────────────────────────────────────────────────

async function advanceToStep4(user: ReturnType<typeof userEvent.setup>) {
  await advanceToStep3(user);
  // Skip past Step 3 — cheapest path that doesn't require mocking
  // createStarterPlans (matches the carry-over deferral story).
  await user.click(screen.getByRole('button', { name: /skip this step/i }));
  await waitFor(() =>
    expect(screen.getByText(/step 4 of 4/i)).toBeInTheDocument(),
  );
}

describe('OnboardingPage — Step 4 (Finish)', () => {
  it('shows the final step heading and the Finish CTA', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep4(user);

    expect(
      screen.getByRole('heading', { name: /you're all set/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /finish.*go to dashboard/i }),
    ).toBeInTheDocument();
  });

  it('Back returns to step 3', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage();
    await advanceToStep4(user);

    await user.click(screen.getByRole('button', { name: /^back$/i }));

    await waitFor(() =>
      expect(screen.getByText(/step 3 of 4/i)).toBeInTheDocument(),
    );
  });

  it('Finish calls markGymOnboarded + refreshAuth and navigates to /dashboard on success', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.markGymOnboarded.mockResolvedValue({
      ok: true,
      data: { id: 'g-1', onboarded_at: '2026-05-26T00:00:00Z' },
    });

    renderPage();
    await advanceToStep4(user);

    await user.click(
      screen.getByRole('button', { name: /finish.*go to dashboard/i }),
    );

    await waitFor(() => expect(mocks.markGymOnboarded).toHaveBeenCalledTimes(1));
    expect(mocks.markGymOnboarded).toHaveBeenCalledWith('g-1');
    await waitFor(() => expect(mocks.refreshAuth).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText('DASHBOARD_PAGE')).toBeInTheDocument(),
    );
  });

  it('surfaces a toast and does NOT navigate when markGymOnboarded fails on Finish', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.markGymOnboarded.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Network unavailable' },
    });

    renderPage();
    await advanceToStep4(user);

    const finishBtn = screen.getByRole('button', {
      name: /finish.*go to dashboard/i,
    });
    await user.click(finishBtn);

    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: 'danger',
          title: "Couldn't finish setup",
          description: 'Network unavailable',
        }),
      );
    });
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
    expect(screen.queryByText('DASHBOARD_PAGE')).not.toBeInTheDocument();
    // Still on step 4 + CTA re-enabled so the user can retry.
    expect(screen.getByText(/step 4 of 4/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /finish.*go to dashboard/i }),
    ).not.toBeDisabled();
  });
});

// ─── debug skip CTA ────────────────────────────────────────────────────────

describe('OnboardingPage — debug skip CTA', () => {
  it('is hidden by default (no ?debug=1)', () => {
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage('/onboarding');

    expect(screen.queryByTestId('onboarding-skip')).not.toBeInTheDocument();
  });

  it('is visible when ?debug=1 is on the URL', () => {
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });

    renderPage('/onboarding?debug=1');

    expect(screen.getByTestId('onboarding-skip')).toBeInTheDocument();
  });

  it('calls markGymOnboarded with the gym id, refreshes auth, and navigates to /dashboard on success', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.markGymOnboarded.mockResolvedValue({
      ok: true,
      data: { id: 'g-1', onboarded_at: '2026-05-26T00:00:00Z' },
    });

    renderPage('/onboarding?debug=1');
    await user.click(screen.getByTestId('onboarding-skip'));

    await waitFor(() => expect(mocks.markGymOnboarded).toHaveBeenCalledTimes(1));
    expect(mocks.markGymOnboarded).toHaveBeenCalledWith('g-1');
    await waitFor(() => expect(mocks.refreshAuth).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('DASHBOARD_PAGE')).toBeInTheDocument());
  });

  it('surfaces a toast and does NOT navigate when markGymOnboarded fails', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedState());
    mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
    mocks.markGymOnboarded.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Network unavailable' },
    });

    renderPage('/onboarding?debug=1');
    await user.click(screen.getByTestId('onboarding-skip'));

    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: 'danger',
          description: 'Network unavailable',
        }),
      );
    });
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
    expect(screen.queryByText('DASHBOARD_PAGE')).not.toBeInTheDocument();
    // Button is re-enabled so the user can retry.
    expect(screen.getByTestId('onboarding-skip')).not.toBeDisabled();
  });
});
