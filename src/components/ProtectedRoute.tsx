import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

type ProtectedRouteProps = {
  children: ReactNode;
};

export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const auth = useAuth();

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

  return <>{children}</>;
}
