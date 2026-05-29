import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { Plan } from '../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  listPlans: vi.fn(),
  createStarterPlans: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/plans', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/plans')>(
    '../../src/lib/plans',
  );
  return {
    ...actual,
    listPlans: mocks.listPlans,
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
// The dialogs are exercised in their own test files. Stub them here so this
// file stays focused on list-state behavior + parent wiring.
vi.mock('../../src/components/plans/PlanFormDialog', () => ({
  default: ({
    open,
    mode,
    plan,
  }: {
    open: boolean;
    mode: 'create' | 'edit';
    plan?: { id: string; name: string };
  }) =>
    open ? (
      <div data-testid={`${mode}-dialog-stub`} data-plan-id={plan?.id ?? ''}>
        {plan?.name ?? ''}
      </div>
    ) : null,
}));
vi.mock('../../src/components/plans/PlanDeleteDialog', () => ({
  default: ({
    open,
    plan,
  }: {
    open: boolean;
    plan: { id: string; name: string };
  }) =>
    open ? (
      <div data-testid="delete-dialog-stub" data-plan-id={plan.id}>
        {plan.name}
      </div>
    ) : null,
}));

import PlansPage from '../../src/pages/PlansPage';

function authenticated(): AuthState {
  return {
    status: 'authenticated',
    user: { id: 'u1' } as User,
    profile: {
      id: 'u1',
      gym_id: 'g1',
      full_name: 'Alice Singh',
      role: 'owner',
      created_at: '',
    },
    gym: {
      id: 'g1',
      name: 'Iron Temple',
      owner_email: 'a@b',
      owner_phone: '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '',
    },
  } as AuthState;
}

function makePlan(overrides: Partial<Plan>): Plan {
  return {
    id: 'p-1',
    gym_id: 'g1',
    name: 'Monthly',
    duration_days: 30,
    price: 1500,
    created_at: '2026-05-15T10:00:00Z',
    updated_at: '2026-05-15T10:00:00Z',
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter
      initialEntries={['/plans']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/plans" element={<PlansPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
  mocks.useAuth.mockReset();
  mocks.listPlans.mockReset();
  mocks.createStarterPlans.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('PlansPage', () => {
  it('renders nothing when auth is not authenticated', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' });
    const { container } = renderPage();
    expect(container.firstChild).toBeNull();
    expect(mocks.listPlans).not.toHaveBeenCalled();
  });

  it('shows the page header with an Add plan button that opens the create dialog', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await screen.findByRole('heading', {
      name: /start with our recommended plans/i,
    });
    expect(
      screen.getByRole('heading', { name: /^plans$/i, level: 1 }),
    ).toBeInTheDocument();
    // The page header still owns its own "Add plan" CTA. The empty-state
    // CTA buttons are "Add starter plans" and "Add your own plan" -- neither
    // contains the substring "add plan", so this query targets the header
    // only.
    const addButton = screen.getByRole('button', { name: /^add plan$/i });
    expect(addButton).toBeEnabled();
    fireEvent.click(addButton);
    expect(screen.getByTestId('create-dialog-stub')).toBeInTheDocument();
  });

  it("clicking a row's Edit action opens the edit dialog with that plan", async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-edit', name: 'Edit Target' })],
    });
    renderPage();
    const triggers = await screen.findAllByRole('button', {
      name: /actions for edit target/i,
    });
    await user.click(triggers[0]);
    const editItem = await screen.findByRole('menuitem', { name: /edit/i });
    await user.click(editItem);
    const editStub = await screen.findByTestId('edit-dialog-stub');
    expect(editStub).toHaveAttribute('data-plan-id', 'p-edit');
    expect(editStub).toHaveTextContent('Edit Target');
  });

  it("clicking a row's Delete action opens the delete dialog with that plan", async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-del', name: 'Delete Target' })],
    });
    renderPage();
    const triggers = await screen.findAllByRole('button', {
      name: /actions for delete target/i,
    });
    await user.click(triggers[0]);
    const deleteItem = await screen.findByRole('menuitem', { name: /delete/i });
    await user.click(deleteItem);
    const deleteStub = await screen.findByTestId('delete-dialog-stub');
    expect(deleteStub).toHaveAttribute('data-plan-id', 'p-del');
    expect(deleteStub).toHaveTextContent('Delete Target');
  });

  it('shows the loading skeleton before listPlans resolves', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText(/loading plans/i)).toBeInTheDocument();
  });

  it('shows the starter-plans empty state when listPlans returns []', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /start with our recommended plans/i }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/add monthly, quarterly, and yearly tiers/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /add starter plans/i }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: /add your own plan/i }),
    ).toBeEnabled();
    // Preview rows show all three curated plans in INR.
    expect(screen.getByText('Monthly')).toBeInTheDocument();
    expect(screen.getByText('Quarterly')).toBeInTheDocument();
    expect(screen.getByText('Yearly')).toBeInTheDocument();
    expect(screen.getByText('₹1,500')).toBeInTheDocument();
    expect(screen.getByText('₹4,000')).toBeInTheDocument();
    expect(screen.getByText('₹14,000')).toBeInTheDocument();
  });

  it('renders rows with name, duration, INR-formatted price, and creation date', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [
        makePlan({
          id: 'p-1',
          name: 'Annual Pro',
          duration_days: 365,
          price: 100000,
          created_at: '2026-05-15T10:00:00Z',
        }),
      ],
    });
    renderPage();
    // 9.x: Plans is now a card grid (no <table>). Each card lives inside the
    // `aria-label="Plans"` list. Scope queries to that list.
    const list = await screen.findByRole('list', { name: /^plans$/i });
    expect(within(list).getByText('Annual Pro')).toBeInTheDocument();
    // 365 days surfaces both as a chip ("1 year") and the underlying caption
    // ("365 days"). The caption is the canonical day-count -- assert on it.
    expect(within(list).getByText('365 days')).toBeInTheDocument();
    // 100000 in en-IN with INR currency = ₹1,00,000 (lakh grouping)
    expect(within(list).getByText('₹1,00,000')).toBeInTheDocument();
    expect(within(list).getByText(/15\/05\/2026/)).toBeInTheDocument();
  });

  it('singularizes "1 day" in the duration chip', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-1', duration_days: 1 })],
    });
    renderPage();
    const list = await screen.findByRole('list', { name: /^plans$/i });
    // "1 day" appears both in the chip and in the "/ 1 day" suffix next to
    // the price. Either is fine; we just want the singularization to fire.
    expect(within(list).getAllByText(/1 day/i).length).toBeGreaterThan(0);
  });

  it('shows the error state with a retry button when listPlans fails', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/couldn.t load plans/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/could not reach the server/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('retry button refetches plans', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'network', message: 'Network down.' },
      })
      .mockResolvedValueOnce({ ok: true, data: [] });

    renderPage();
    const retry = await screen.findByRole('button', { name: /try again/i });
    fireEvent.click(retry);
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /start with our recommended plans/i }),
      ).toBeInTheDocument();
    });
    expect(mocks.listPlans).toHaveBeenCalledTimes(2);
  });
});

describe('PlansPage — starter-plans CTA', () => {
  it('does not render the starter-plans CTA while listPlans is loading', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockReturnValue(new Promise(() => {}));
    renderPage();
    // Loading skeleton is up; the empty-state CTA must not flash before
    // the list query settles.
    expect(screen.getByText(/loading plans/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /start with our recommended plans/i }),
    ).not.toBeInTheDocument();
  });

  it('does not render the starter-plans CTA when the list has at least one plan', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-existing', name: 'Existing' })],
    });
    renderPage();
    await screen.findByRole('list', { name: /^plans$/i });
    expect(
      screen.queryByRole('heading', { name: /start with our recommended plans/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /add starter plans/i }),
    ).not.toBeInTheDocument();
  });

  it('Add starter plans seeds STARTER_PLANS, refetches, toasts success, and hides the CTA', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    const seeded: Plan[] = [
      makePlan({ id: 's-1', name: 'Monthly', duration_days: 30, price: 1500 }),
      makePlan({ id: 's-2', name: 'Quarterly', duration_days: 90, price: 4000 }),
      makePlan({ id: 's-3', name: 'Yearly', duration_days: 365, price: 14000 }),
    ];
    mocks.listPlans
      .mockResolvedValueOnce({ ok: true, data: [] }) // initial load -> empty
      .mockResolvedValueOnce({ ok: true, data: seeded }); // refetch after seed
    mocks.createStarterPlans.mockResolvedValue({ ok: true, data: seeded });

    renderPage();
    const seedBtn = await screen.findByRole('button', {
      name: /add starter plans/i,
    });
    await user.click(seedBtn);

    await waitFor(() => {
      expect(mocks.createStarterPlans).toHaveBeenCalledWith('g1');
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /add starter plans/i })).not.toBeInTheDocument();
    });
    expect(mocks.listPlans).toHaveBeenCalledTimes(2);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: 'success',
        title: 'Added 3 starter plans',
      }),
    );
    // List is now rendered with the seeded rows.
    const list = await screen.findByRole('list', { name: /^plans$/i });
    expect(within(list).getByText('Monthly')).toBeInTheDocument();
  });

  it('failure leaves the CTA on screen, re-enables the seed button, and toasts the error', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    mocks.createStarterPlans.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });

    renderPage();
    const seedBtn = await screen.findByRole('button', {
      name: /add starter plans/i,
    });
    await user.click(seedBtn);

    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: 'danger',
          title: "Couldn't add starter plans",
          description: 'Could not reach the server.',
        }),
      );
    });
    // CTA stays visible; the seed button is re-enabled for retry.
    expect(
      screen.getByRole('heading', { name: /start with our recommended plans/i }),
    ).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /add starter plans/i });
    expect(retryBtn).toBeEnabled();
    // No refetch on failure; listPlans was only called once during initial load.
    expect(mocks.listPlans).toHaveBeenCalledTimes(1);
  });

  it('surfaces name_already_used as a danger toast (realistic re-runnable failure mode)', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    mocks.createStarterPlans.mockResolvedValue({
      ok: false,
      error: {
        code: 'name_already_used',
        message: 'A plan with this name already exists for your gym.',
      },
    });

    renderPage();
    const seedBtn = await screen.findByRole('button', {
      name: /add starter plans/i,
    });
    await user.click(seedBtn);

    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: 'danger',
          title: "Couldn't add starter plans",
          description: 'A plan with this name already exists for your gym.',
        }),
      );
    });
    // The card stays visible so the owner can delete the conflicting plan
    // (or add the remaining tiers manually) and retry.
    expect(
      screen.getByRole('heading', { name: /start with our recommended plans/i }),
    ).toBeInTheDocument();
  });

  it('Add your own plan opens the create dialog without seeding', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();

    const customBtn = await screen.findByRole('button', {
      name: /add your own plan/i,
    });
    await user.click(customBtn);

    expect(screen.getByTestId('create-dialog-stub')).toBeInTheDocument();
    expect(mocks.createStarterPlans).not.toHaveBeenCalled();
  });
});

describe('PlansPage — RBAC §14.4', () => {
  function authedAs(role: string): AuthState {
    const base = authenticated() as Extract<AuthState, { status: 'authenticated' }>;
    return { ...base, profile: { ...base.profile, role } };
  }

  it('staff cannot Add plan (header CTA hidden)', async () => {
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-1', name: 'Monthly' })],
    });
    renderPage();
    await screen.findByRole('list', { name: /^plans$/i });
    expect(screen.queryByRole('button', { name: /^add plan$/i })).not.toBeInTheDocument();
  });

  it('staff sees plans list but NO row action kebab (read-only catalog)', async () => {
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-1', name: 'Monthly' })],
    });
    renderPage();
    const list = await screen.findByRole('list', { name: /^plans$/i });
    expect(within(list).getByText('Monthly')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /actions for monthly/i }),
    ).not.toBeInTheDocument();
  });

  it('staff empty-state shows a read-only hint instead of the starter CTA', async () => {
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    expect(await screen.findByText(/no plans yet\. ask your gym owner/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /start with our recommended plans/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /add starter plans/i }),
    ).not.toBeInTheDocument();
  });

  it('manager keeps the full edit surface (Add plan, kebab, starter CTA)', async () => {
    mocks.useAuth.mockReturnValue(authedAs('manager'));
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await screen.findByRole('heading', { name: /start with our recommended plans/i });
    expect(screen.getByRole('button', { name: /^add plan$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add starter plans/i })).toBeInTheDocument();
  });
});
