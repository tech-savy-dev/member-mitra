import { act, renderHook, waitFor } from '@testing-library/react';
import type { Session, User } from '@supabase/supabase-js';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// useOnboardingStatus reads gym.onboarded_at off the shared <AuthProvider>.
// We exercise it through the same supabase mock useAuth uses -- one provider
// boot per render, then drive auth-state transitions via the onAuthStateChange
// callback to simulate refreshes (e.g. after markGymOnboarded fires).

type AuthCallback = (event: string, session: Session | null) => void;

const captured = vi.hoisted(() => ({
  authCallback: null as AuthCallback | null,
  unsubscribe: vi.fn(),
}));

const supabaseMock = vi.hoisted(() => ({
  auth: {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
  },
  from: vi.fn(),
}));

vi.mock('../../src/lib/supabase', () => ({
  supabase: supabaseMock,
}));

import { AuthProvider } from '../../src/hooks/useAuth';
import { useOnboardingStatus } from '../../src/hooks/useOnboardingStatus';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

function fakeUser(id = 'user-1', email = 'alice@example.com'): User {
  return {
    id,
    email,
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '',
  } as User;
}

function fakeSession(user: User): Session {
  return {
    access_token: 't',
    refresh_token: 'r',
    expires_in: 3600,
    expires_at: 9999999999,
    token_type: 'bearer',
    user,
  } as Session;
}

function fakeProfileRow(onboardedAt: string | null) {
  return {
    id: 'user-1',
    gym_id: 'gym-1',
    full_name: 'Alice Singh',
    role: 'owner',
    created_at: '2026-01-01T00:00:00Z',
    gym: {
      id: 'gym-1',
      name: 'Iron Temple',
      owner_email: 'alice@example.com',
      owner_phone: '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '2026-01-01T00:00:00Z',
      onboarded_at: onboardedAt,
    },
  };
}

function setupProfileQuery(result: { data: unknown; error: unknown }): void {
  const single = vi.fn().mockResolvedValue(result);
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  supabaseMock.from.mockReturnValue({ select });
}

beforeEach(() => {
  supabaseMock.auth.getSession.mockReset();
  supabaseMock.auth.onAuthStateChange.mockReset();
  supabaseMock.from.mockReset();
  captured.authCallback = null;
  captured.unsubscribe.mockReset();

  supabaseMock.auth.onAuthStateChange.mockImplementation((cb: AuthCallback) => {
    captured.authCallback = cb;
    return { data: { subscription: { unsubscribe: captured.unsubscribe } } };
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('useOnboardingStatus', () => {
  it('returns needsOnboarding=false while auth is still loading (avoid redirect-flash)', async () => {
    // Hang the session fetch so the provider stays in 'loading'.
    supabaseMock.auth.getSession.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useOnboardingStatus(), { wrapper });
    expect(result.current.needsOnboarding).toBe(false);
  });

  it('returns needsOnboarding=false for an unauthenticated visitor', async () => {
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    const { result } = renderHook(() => useOnboardingStatus(), { wrapper });
    await waitFor(() => expect(result.current.needsOnboarding).toBe(false));
  });

  it('returns needsOnboarding=true when the authenticated gym has onboarded_at=null', async () => {
    const user = fakeUser();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: fakeSession(user) },
      error: null,
    });
    setupProfileQuery({ data: fakeProfileRow(null), error: null });

    const { result } = renderHook(() => useOnboardingStatus(), { wrapper });
    await waitFor(() => expect(result.current.needsOnboarding).toBe(true));
  });

  it('returns needsOnboarding=false when the authenticated gym has a timestamp', async () => {
    const user = fakeUser();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: fakeSession(user) },
      error: null,
    });
    setupProfileQuery({
      data: fakeProfileRow('2026-05-25T10:00:00Z'),
      error: null,
    });

    const { result } = renderHook(() => useOnboardingStatus(), { wrapper });
    await waitFor(() => expect(result.current.needsOnboarding).toBe(false));
  });

  it('flips needsOnboarding→false reactively when the gym row updates (post-markGymOnboarded refresh)', async () => {
    // Start with a freshly signed-up gym (onboarded_at null → needsOnboarding=true).
    const user = fakeUser();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: fakeSession(user) },
      error: null,
    });
    setupProfileQuery({ data: fakeProfileRow(null), error: null });

    const { result } = renderHook(() => useOnboardingStatus(), { wrapper });
    await waitFor(() => expect(result.current.needsOnboarding).toBe(true));

    // Simulate a refresh: the wizard finished and the next profile fetch
    // brings back a row with onboarded_at set. Trigger via onAuthStateChange.
    setupProfileQuery({
      data: fakeProfileRow('2026-05-25T10:00:00Z'),
      error: null,
    });
    await act(async () => {
      captured.authCallback?.('TOKEN_REFRESHED', fakeSession(user));
    });

    await waitFor(() => expect(result.current.needsOnboarding).toBe(false));
  });
});
