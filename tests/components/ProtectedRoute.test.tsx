import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { OnboardingStatus } from '../../src/hooks/useOnboardingStatus';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  useOnboardingStatus: vi.fn<() => OnboardingStatus>(),
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: mocks.useAuth,
}));

vi.mock('../../src/hooks/useOnboardingStatus', () => ({
  useOnboardingStatus: mocks.useOnboardingStatus,
}));

import ProtectedRoute from '../../src/components/ProtectedRoute';

function renderWithRouter(initialPath: string = '/dashboard') {
  return render(
    <MemoryRouter
      initialEntries={[initialPath]}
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
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <div>SETTINGS_CONTENT</div>
            </ProtectedRoute>
          }
        />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute>
              <div>ONBOARDING_CONTENT</div>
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
    gym: {
      id: 'g1',
      name: 'Iron Temple',
      owner_email: 'a@b',
      owner_phone: '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '',
      onboarded_at: '2026-05-25T10:00:00Z',
    },
  } as AuthState;
}

beforeEach(() => {
  mocks.useAuth.mockReset();
  mocks.useOnboardingStatus.mockReset();
  // Default to "fully onboarded" so existing tests keep their original
  // semantics; the onboarding-gate suite overrides per-case.
  mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: false });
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

  describe('onboarding gate', () => {
    it('redirects to /onboarding when authenticated user still needs onboarding', () => {
      mocks.useAuth.mockReturnValue(authenticatedState());
      mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
      renderWithRouter('/dashboard');
      expect(screen.getByText('ONBOARDING_CONTENT')).toBeInTheDocument();
      expect(screen.queryByText('DASHBOARD_CONTENT')).not.toBeInTheDocument();
    });

    it('does NOT redirect while ON /onboarding itself (avoids loop)', () => {
      mocks.useAuth.mockReturnValue(authenticatedState());
      mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
      renderWithRouter('/onboarding');
      expect(screen.getByText('ONBOARDING_CONTENT')).toBeInTheDocument();
    });

    it('keeps /settings reachable so the owner can still sign out mid-onboarding', () => {
      mocks.useAuth.mockReturnValue(authenticatedState());
      mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: true });
      renderWithRouter('/settings');
      expect(screen.getByText('SETTINGS_CONTENT')).toBeInTheDocument();
      expect(screen.queryByText('ONBOARDING_CONTENT')).not.toBeInTheDocument();
    });

    it('passes through to the requested route once onboarding is done', () => {
      mocks.useAuth.mockReturnValue(authenticatedState());
      mocks.useOnboardingStatus.mockReturnValue({ needsOnboarding: false });
      renderWithRouter('/dashboard');
      expect(screen.getByText('DASHBOARD_CONTENT')).toBeInTheDocument();
      expect(screen.queryByText('ONBOARDING_CONTENT')).not.toBeInTheDocument();
    });
  });
});
