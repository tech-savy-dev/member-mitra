import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { Member } from '../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  listMembers: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/members', () => ({ listMembers: mocks.listMembers }));

import DashboardPage from '../../src/pages/DashboardPage';

function makeMember(overrides: Partial<Member>): Member {
  return {
    id: 'm-1',
    gym_id: 'g1',
    name: 'Test',
    phone: '+919820014523',
    email: null,
    joined_on: '2026-01-01',
    plan_id: null,
    current_expiry_date: null,
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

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

function renderDashboard() {
  return render(
    <MemoryRouter
      initialEntries={['/dashboard']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/members" element={<div>MEMBERS_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
  mocks.useAuth.mockReset();
  mocks.listMembers.mockReset();
  // Default: empty list -> count 0. Specific tests can override.
  mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function awaitActiveCount(expected: string) {
  await waitFor(() => {
    const cards = screen.getAllByText(expected);
    expect(cards.length).toBeGreaterThan(0);
  });
}

describe('DashboardPage', () => {
  it('greets the owner by first name and names the gym in the description', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(
      screen.getByRole('heading', { name: /welcome back, alice/i, level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/iron temple/i)).toBeInTheDocument();
  });

  it('renders the four KPI stat cards', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByText('Active members')).toBeInTheDocument();
    expect(screen.getByText('Expiring this week')).toBeInTheDocument();
    expect(screen.getByText('Monthly revenue')).toBeInTheDocument();
    expect(screen.getByText('Pending payments')).toBeInTheDocument();
  });

  it('shows the Recent activity card with the empty state and a deep link to /members', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByRole('heading', { name: /recent activity/i })).toBeInTheDocument();
    expect(screen.getByText(/no activity yet/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /go to members/i })).toHaveAttribute(
      'href',
      '/members',
    );
  });

  it('renders nothing when auth state is not authenticated (defensive guard)', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' });
    const { container } = renderDashboard();
    expect(container.firstChild).toBeNull();
    // listMembers must not be called when unauthenticated.
    expect(mocks.listMembers).not.toHaveBeenCalled();
  });
});

describe('DashboardPage — Active members KPI', () => {
  it('shows a loading placeholder before listMembers resolves', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockReturnValue(new Promise(() => {}));
    renderDashboard();
    expect(screen.getByText('…')).toBeInTheDocument();
  });

  it('counts only members whose derived status is "active"', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        // future expiry, stored active -> derived active
        makeMember({ id: '1', current_expiry_date: '2026-06-15', status: 'active' }),
        // future expiry, stored active -> derived active
        makeMember({ id: '2', current_expiry_date: '2027-01-01', status: 'active' }),
        // past expiry, stored active -> derived expired (NOT counted)
        makeMember({ id: '3', current_expiry_date: '2026-01-01', status: 'active' }),
        // stored paused -> NOT counted
        makeMember({ id: '4', current_expiry_date: '2026-06-15', status: 'paused' }),
        // no expiry yet, stored active -> derived active (new member, no plan)
        makeMember({ id: '5', current_expiry_date: null, status: 'active' }),
      ],
    });
    renderDashboard();
    await awaitActiveCount('3');
  });

  it('shows em-dash when listMembers fails', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Network down.' },
    });
    renderDashboard();
    await waitFor(() => {
      expect(screen.getByText('—')).toBeInTheDocument();
    });
  });
});
