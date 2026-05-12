import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));

import DashboardPage from '../../src/pages/DashboardPage';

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
  mocks.useAuth.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('DashboardPage', () => {
  it('greets the owner by first name and names the gym in the description', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    expect(
      screen.getByRole('heading', { name: /welcome back, alice/i, level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/iron temple/i)).toBeInTheDocument();
  });

  it('renders the four KPI stat cards', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    expect(screen.getByText('Active members')).toBeInTheDocument();
    expect(screen.getByText('Expiring this week')).toBeInTheDocument();
    expect(screen.getByText('Monthly revenue')).toBeInTheDocument();
    expect(screen.getByText('Pending payments')).toBeInTheDocument();
  });

  it('shows the Recent activity card with the empty state and a deep link to /members', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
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
  });
});
