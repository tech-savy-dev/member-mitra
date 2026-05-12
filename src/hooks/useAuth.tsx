// Centralized auth state. <AuthProvider> performs ONE session+profile fetch
// per app load and shares the resolved state through context, so every
// useAuth() consumer (ProtectedRoute, DashboardPage, UserMenu, ...) sees
// the same value without re-fetching or re-flicking through 'loading'.

import {
  createContext,
  useContext,
  useEffect,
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

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let mounted = true;

    async function syncFromSession(user: User | null): Promise<void> {
      if (!user) {
        if (mounted) setState({ status: 'unauthenticated' });
        return;
      }

      const { data, error } = await supabase
        .from('profiles')
        .select('id, gym_id, full_name, role, created_at, gym:gyms(*)')
        .eq('id', user.id)
        .single();

      if (!mounted) return;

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
    }

    void supabase.auth
      .getSession()
      .then(({ data }) => syncFromSession(data.session?.user ?? null))
      .catch(() => {
        if (mounted) setState({ status: 'unauthenticated' });
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncFromSession(session?.user ?? null);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
