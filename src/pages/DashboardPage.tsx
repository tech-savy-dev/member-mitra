import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Logo from '../components/Logo';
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
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-indigo-50 font-sans antialiased">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <header className="flex items-center justify-between gap-3 mb-6 sm:mb-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <Logo className="h-9 w-9 shrink-0" />
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight truncate">
              {auth.gym.name}
            </h1>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            className="shrink-0 h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-4 focus:ring-slate-200 shadow-sm transition-all"
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </header>

        <section className="rounded-3xl bg-white p-8 sm:p-10 shadow-xl shadow-indigo-100/60 ring-1 ring-slate-100 text-center">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-indigo-50 ring-1 ring-indigo-100 flex items-center justify-center mb-5">
            <svg
              viewBox="0 0 24 24"
              className="h-6 w-6 text-indigo-600"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
            </svg>
          </div>
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            Welcome, {auth.profile.full_name}.
          </h2>
          <p className="mt-2 text-sm text-slate-600 max-w-sm mx-auto leading-relaxed">
            Your dashboard is empty for now. Members, plans, and reminders ship
            in the next steps of the build order.
          </p>
        </section>
      </div>
    </div>
  );
}
