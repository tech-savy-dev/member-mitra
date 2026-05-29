// Reads the current gym's onboarding state out of the shared <AuthProvider>
// (Step 12.1 baseline) so the route gate (sub-step 13.3) can redirect new
// signups to /onboarding without a separate fetch.
//
// Design notes:
//   * Source of truth is auth.gym.onboarded_at, which AuthProvider already
//     pulls in its single profile+gym query. We deliberately do NOT issue
//     another DB round-trip from this hook -- a second fetch would race the
//     provider's mutations (e.g. markGymOnboarded → useRefreshAuth) and
//     create flicker between /onboarding and /dashboard.
//   * `needsOnboarding` is false during 'loading' so we don't redirect-flash
//     before auth resolves. The route gate already has a 'loading' guard;
//     surfacing false here keeps that branch coherent.
//   * Unauthenticated users return needsOnboarding === false -- the route
//     gate will redirect them to /login anyway.
//   * Reactive: any AuthProvider refresh that lands a fresher gym row (from
//     markGymOnboarded, updateOwnerPhone, etc.) re-renders consumers.

import { useAuth } from './useAuth';

export type OnboardingStatus = {
  needsOnboarding: boolean;
};

export function useOnboardingStatus(): OnboardingStatus {
  const state = useAuth();
  if (state.status !== 'authenticated') return { needsOnboarding: false };
  return { needsOnboarding: state.gym.onboarded_at === null };
}
