import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  signOut: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/auth', () => ({
  signUpGymOwner: vi.fn(),
  signIn: vi.fn(),
  signOut: mocks.signOut,
}));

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
        <Route path="/login" element={<div>LOGIN_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.useAuth.mockReset();
  mocks.signOut.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('DashboardPage', () => {
  it('shows the gym name and owner full name', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    expect(screen.getByRole('heading', { name: 'Iron Temple' })).toBeInTheDocument();
    expect(screen.getByText(/welcome, alice singh/i)).toBeInTheDocument();
  });

  it('renders nothing when auth state is not authenticated (defensive guard)', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' });
    const { container } = renderDashboard();
    expect(container.firstChild).toBeNull();
  });

  it('signs out and navigates to /login when the sign-out button is clicked', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.signOut.mockResolvedValueOnce({ ok: true, data: null });
    const user = userEvent.setup();

    renderDashboard();
    await user.click(screen.getByRole('button', { name: /sign out/i }));

    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('LOGIN_PAGE')).toBeInTheDocument();
  });
});
