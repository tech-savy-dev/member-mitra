import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useOnboardingStatus } from '../hooks/useOnboardingStatus';

type ProtectedRouteProps = {
  children: ReactNode;
};

// Paths that stay reachable while a freshly-signed-up gym still needs to
// finish the onboarding wizard. /onboarding is obvious (otherwise the gate
// would redirect into itself). /settings is the explicit escape hatch per
// Step 13.1 spec: the owner must still be able to sign out without first
// completing the wizard.
const ONBOARDING_REDIRECT_EXEMPT = new Set<string>(['/onboarding', '/settings']);

export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const auth = useAuth();
  const location = useLocation();
  const { needsOnboarding } = useOnboardingStatus();

  if (auth.status === 'loading') {
    return (
      <div
        className="min-h-screen flex items-center justify-center bg-slate-50"
        aria-busy="true"
        role="status"
      >
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  if (auth.status === 'unauthenticated') {
    return <Navigate to="/login" replace />;
  }

  if (needsOnboarding && !ONBOARDING_REDIRECT_EXEMPT.has(location.pathname)) {
    return <Navigate to="/onboarding" replace />;
  }

  return <>{children}</>;
}
