import { act, renderHook, waitFor } from '@testing-library/react';
import type { Session, User } from '@supabase/supabase-js';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { AuthProvider, useAuth } from '../../src/hooks/useAuth';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

function fakeUser(id = 'user-1', email = 'alice@example.com'): User {
  return { id, email, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } as User;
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

function fakeProfileRow(overrides: Record<string, unknown> = {}) {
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
    },
    ...overrides,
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

describe('useAuth', () => {
  it('starts in loading state on first render', async () => {
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current.status).toBe('loading');
    // Drain the pending getSession resolution so React's act() warning does not
    // leak into the next test.
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));
  });

  it('transitions to unauthenticated when there is no session', async () => {
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));
  });

  it('transitions to authenticated when session and profile both load', async () => {
    const user = fakeUser();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: fakeSession(user) },
      error: null,
    });
    setupProfileQuery({ data: fakeProfileRow(), error: null });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));

    if (result.current.status === 'authenticated') {
      expect(result.current.user.id).toBe('user-1');
      expect(result.current.profile.full_name).toBe('Alice Singh');
      expect(result.current.profile.role).toBe('owner');
      expect(result.current.gym.name).toBe('Iron Temple');
      expect(result.current.gym.id).toBe('gym-1');
    }
  });

  it('falls back to unauthenticated when the profile query errors (e.g. RLS denies)', async () => {
    const user = fakeUser();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: fakeSession(user) },
      error: null,
    });
    setupProfileQuery({ data: null, error: { message: 'permission denied' } });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));
  });

  it('updates state when onAuthStateChange fires with a new session', async () => {
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    setupProfileQuery({
      data: fakeProfileRow({
        id: 'user-2',
        gym_id: 'gym-2',
        full_name: 'Bob Iyer',
        gym: {
          id: 'gym-2',
          name: 'Steel House',
          owner_email: 'bob@example.com',
          owner_phone: '+919820014523',
          plan_type: 'free',
          country: 'IN',
          currency: 'INR',
          created_at: '2026-01-01T00:00:00Z',
        },
      }),
      error: null,
    });

    await act(async () => {
      captured.authCallback?.('SIGNED_IN', fakeSession(fakeUser('user-2', 'bob@example.com')));
    });

    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    if (result.current.status === 'authenticated') {
      expect(result.current.gym.name).toBe('Steel House');
    }
  });

  it('returns to unauthenticated when onAuthStateChange fires with null session', async () => {
    const user = fakeUser();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: fakeSession(user) },
      error: null,
    });
    setupProfileQuery({ data: fakeProfileRow(), error: null });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));

    await act(async () => {
      captured.authCallback?.('SIGNED_OUT', null);
    });

    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));
  });

  it('unsubscribes from auth state changes on unmount', async () => {
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));
    unmount();
    expect(captured.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
