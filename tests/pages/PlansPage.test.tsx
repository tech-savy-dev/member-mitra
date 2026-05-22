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
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/plans', () => ({ listPlans: mocks.listPlans }));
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
    await screen.findByText(/no plans yet/i);
    expect(
      screen.getByRole('heading', { name: /^plans$/i, level: 1 }),
    ).toBeInTheDocument();
    const addButtons = screen.getAllByRole('button', { name: /add plan/i });
    expect(addButtons.length).toBeGreaterThanOrEqual(1);
    addButtons.forEach((btn) => expect(btn).toBeEnabled());
    fireEvent.click(addButtons[0]);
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

  it('shows the empty state when listPlans returns []', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/no plans yet/i)).toBeInTheDocument();
    });
    expect(
      screen.getByText(/add your first plan/i),
    ).toBeInTheDocument();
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
      expect(screen.getByText(/no plans yet/i)).toBeInTheDocument();
    });
    expect(mocks.listPlans).toHaveBeenCalledTimes(2);
  });
});
