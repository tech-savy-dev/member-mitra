import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: mocks.useAuth,
}));

import ProtectedRoute from '../../src/components/ProtectedRoute';

function renderWithRouter() {
  return render(
    <MemoryRouter
      initialEntries={['/dashboard']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <div>DASHBOARD_CONTENT</div>
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<div>LOGIN_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function authenticatedState(): AuthState {
  return {
    status: 'authenticated',
    user: { id: 'u1' } as User,
    profile: {
      id: 'u1',
      gym_id: 'g1',
      full_name: 'Alice',
      role: 'owner',
      created_at: '',
    },
    gym: { id: 'g1', name: 'Iron Temple', owner_email: 'a@b', plan_type: 'free', created_at: '' },
  } as AuthState;
}

beforeEach(() => {
  mocks.useAuth.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('ProtectedRoute', () => {
  it('renders children when authenticated', () => {
    mocks.useAuth.mockReturnValue(authenticatedState());
    renderWithRouter();
    expect(screen.getByText('DASHBOARD_CONTENT')).toBeInTheDocument();
  });

  it('renders loading state while auth resolves', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' });
    renderWithRouter();
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
    expect(screen.queryByText('DASHBOARD_CONTENT')).not.toBeInTheDocument();
  });

  it('redirects to /login when unauthenticated', () => {
    mocks.useAuth.mockReturnValue({ status: 'unauthenticated' });
    renderWithRouter();
    expect(screen.getByText('LOGIN_PAGE')).toBeInTheDocument();
    expect(screen.queryByText('DASHBOARD_CONTENT')).not.toBeInTheDocument();
  });
});
