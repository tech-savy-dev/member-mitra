import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { PaymentWithRefs } from '../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  listPayments: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/paymentsList', () => ({ listPayments: mocks.listPayments }));

import PaymentsPage from '../../src/pages/PaymentsPage';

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

function makePayment(overrides: Partial<PaymentWithRefs> = {}): PaymentWithRefs {
  return {
    id: 'pay-1',
    gym_id: 'g1',
    member_id: 'm-1',
    plan_id: 'plan-1',
    amount_paise: 150000,
    currency: 'INR',
    status: 'paid',
    method: 'cash',
    provider: null,
    provider_link_id: null,
    provider_payment_id: null,
    short_url: null,
    reference_id: null,
    expires_at: null,
    paid_on: '2026-05-15',
    created_at: '2026-05-15T10:00:00Z',
    updated_at: '2026-05-15T10:00:00Z',
    members: { name: 'Asha Patel' },
    plans: { name: 'Monthly' },
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter
      initialEntries={['/payments']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/payments" element={<PaymentsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.useAuth.mockReturnValue(authenticated());
  mocks.listPayments.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('PaymentsPage', () => {
  it('renders nothing while unauthenticated', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' } as AuthState);
    renderPage();
    expect(screen.queryByRole('heading', { name: /payments/i })).not.toBeInTheDocument();
  });

  it('shows the loading skeleton while listPayments is in-flight', () => {
    mocks.listPayments.mockReturnValue(new Promise(() => {})); // never resolves
    renderPage();
    expect(screen.getByText(/loading payments/i)).toBeInTheDocument();
  });

  it('renders the empty state when no payments', async () => {
    mocks.listPayments.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await waitFor(() =>
      expect(screen.getByText(/no payments yet/i)).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/send a payment link or record a cash payment/i),
    ).toBeInTheDocument();
  });

  it('renders paid cash row with member, plan, amount, status pill, and paid date', async () => {
    // JSDOM applies no CSS, so both the desktop table and mobile list render.
    // Every cell appears twice -> assertions use getAllByText.
    mocks.listPayments.mockResolvedValue({ ok: true, data: [makePayment()] });
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Asha Patel').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Monthly').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹1,500').length).toBeGreaterThan(0);
    // Method label appears as the table cell + interpolated into the mobile
    // "Plan · Method" sub-line, so .Cash. may match in different ways.
    expect(screen.getAllByText(/cash/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Paid').length).toBeGreaterThan(0);
    // paid_on '2026-05-15' -> DD/MM/YYYY = 15/05/2026. Renders in the
    // desktop "Paid on" cell AND the mobile sub-line ("Paid 15/05/2026").
    expect(screen.getAllByText(/15\/05\/2026/).length).toBeGreaterThan(0);
  });

  it('renders pending Razorpay row with empty paid_on and pending pill', async () => {
    mocks.listPayments.mockResolvedValue({
      ok: true,
      data: [
        makePayment({
          id: 'pay-2',
          method: 'razorpay',
          provider: 'razorpay',
          status: 'pending',
          paid_on: null,
          short_url: 'https://rzp.io/x',
        }),
      ],
    });
    renderPage();
    await waitFor(() => expect(screen.getAllByText(/razorpay/i).length).toBeGreaterThan(0));
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
  });

  it('renders row with deleted plan as "No plan" placeholder without crashing', async () => {
    mocks.listPayments.mockResolvedValue({
      ok: true,
      data: [makePayment({ plan_id: null, plans: null })],
    });
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Asha Patel').length).toBeGreaterThan(0));
    // The rich layout renders deleted plans as the italic "No plan" hint.
    expect(screen.getAllByText('No plan').length).toBeGreaterThan(0);
  });

  it('renders the error state and a Try again button when listPayments fails', async () => {
    mocks.listPayments.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'connection lost' },
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByText(/couldn't load payments/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/connection lost/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('PaymentsPage — RBAC §14.4 (payments.viewTotals)', () => {
  function authedAs(role: string): AuthState {
    const base = authenticated() as Extract<AuthState, { status: 'authenticated' }>;
    return { ...base, profile: { ...base.profile, role } };
  }

  it('owner sees the analytics hero strip', async () => {
    mocks.useAuth.mockReturnValue(authedAs('owner'));
    mocks.listPayments.mockResolvedValue({ ok: true, data: [makePayment()] });
    renderPage();
    // The lazy <PaymentsAnalytics> chunk renders "Today's collection" as
    // the hero label -- match it to confirm the section mounted.
    await waitFor(() => {
      expect(screen.getByText(/today.?s collection/i)).toBeInTheDocument();
    });
  });

  it('staff sees rows but NOT the analytics hero strip (payments.viewTotals denied)', async () => {
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listPayments.mockResolvedValue({ ok: true, data: [makePayment()] });
    renderPage();
    // Wait for the row body to render so we know the page actually loaded.
    await waitFor(() => {
      expect(screen.getByText(/asha patel/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/today.?s collection/i)).not.toBeInTheDocument();
  });
});
