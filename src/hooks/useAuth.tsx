// Centralized auth state. <AuthProvider> performs ONE session+profile fetch
// per app load and shares the resolved state through context, so every
// useAuth() consumer (ProtectedRoute, DashboardPage, UserMenu, ...) sees
// the same value without re-fetching or re-flicking through 'loading'.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Gym, Profile } from '../types/models';

export type AuthState =
  | { status: 'loading' }
  | { status: 'unauthenticated' }
  | { status: 'authenticated'; user: User; profile: Profile; gym: Gym };

// The context carries the state plus a `refresh()` callback. The callback
// re-fetches the current profile + gym row so mutations like
// updateOwnerPhone (Step 12.1) can land in the shared auth state without a
// full-page reload. Most consumers only need the state -- they keep calling
// useAuth() -- and a small number reach for useRefreshAuth() to force a
// re-pull after a successful mutation.
type AuthContextValue = {
  state: AuthState;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  // Track liveness so the async DB call doesn't setState after unmount.
  const mountedRef = useRef(true);

  const syncFromSession = useCallback(async (user: User | null): Promise<void> => {
    if (!user) {
      if (mountedRef.current) setState({ status: 'unauthenticated' });
      return;
    }

    const { data, error } = await supabase
      .from('profiles')
      .select('id, gym_id, full_name, role, created_at, gym:gyms(*)')
      .eq('id', user.id)
      .single();

    if (!mountedRef.current) return;

    if (error || !data || !data.gym) {
      setState({ status: 'unauthenticated' });
      return;
    }

    const { gym, ...profileFields } = data;
    setState({
      status: 'authenticated',
      user,
      profile: profileFields as Profile,
      gym: gym as Gym,
    });
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const { data } = await supabase.auth.getSession();
    await syncFromSession(data.session?.user ?? null);
  }, [syncFromSession]);

  useEffect(() => {
    mountedRef.current = true;

    void supabase.auth
      .getSession()
      .then(({ data }) => syncFromSession(data.session?.user ?? null))
      .catch(() => {
        if (mountedRef.current) setState({ status: 'unauthenticated' });
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncFromSession(session?.user ?? null);
    });

    return () => {
      mountedRef.current = false;
      sub.subscription.unsubscribe();
    };
  }, [syncFromSession]);

  return (
    <AuthContext.Provider value={{ state, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx.state;
}

export function useRefreshAuth(): () => Promise<void> {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useRefreshAuth must be used inside <AuthProvider>');
  }
  return ctx.refresh;
}
