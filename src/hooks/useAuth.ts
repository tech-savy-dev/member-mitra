// React hook exposing the authenticated user's session, profile, and gym.
// Subscribes to supabase.auth.onAuthStateChange so the UI refreshes
// automatically on sign-in / sign-out / token refresh.

import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Gym, Profile } from '../types/models';

export type AuthState =
  | { status: 'loading' }
  | { status: 'unauthenticated' }
  | { status: 'authenticated'; user: User; profile: Profile; gym: Gym };

export function useAuth(): AuthState {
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
        // Authenticated user whose profile/gym row vanished or RLS blocked it
        // -- treat as unauthenticated so the UI re-prompts login.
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

    void supabase.auth.getSession().then(({ data }) => {
      void syncFromSession(data.session?.user ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncFromSession(session?.user ?? null);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return state;
}
