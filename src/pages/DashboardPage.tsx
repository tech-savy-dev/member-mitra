import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { signOut } from '../lib/auth';

export default function DashboardPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    await signOut();
    navigate('/login', { replace: true });
  }

  // ProtectedRoute guarantees this; the guard keeps TS narrowing happy.
  if (auth.status !== 'authenticated') return null;

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="max-w-2xl mx-auto">
        <header className="flex items-center justify-between gap-4 mb-6 sm:mb-8">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">
            {auth.gym.name}
          </h1>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            className="shrink-0 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-700 font-medium hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-slate-900 focus:ring-offset-2"
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </header>
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <h2 className="text-lg font-semibold text-slate-900">
            Welcome, {auth.profile.full_name}.
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Your dashboard is empty for now. Members, plans, and reminders ship
            in the next steps of the build order.
          </p>
        </section>
      </div>
    </div>
  );
}
