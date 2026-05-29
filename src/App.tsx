import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import AppShell from './components/layout/AppShell';
import ProtectedRoute from './components/ProtectedRoute';
import RequirePermission from './components/RequirePermission';
import { ThemeProvider } from './components/ThemeProvider';
import { ToastProvider, TooltipProvider } from './components/ui';
import { PERMISSIONS } from './lib/permissions';
import { AuthProvider, useAuth } from './hooks/useAuth';
import DashboardPage from './pages/DashboardPage';
// LandingPage is unauth-only and never co-renders with the app shell, so
// it goes in its own chunk -- keeps the main bundle under the 200 KB gz
// ceiling from CLAUDE.md §9. Suspense fallback is `null` because the
// chunk is tiny (~3-4 KB gz) and a flash of nothing is preferable to a
// loading shimmer on a landing page.
const LandingPage = lazy(() => import('./pages/LandingPage'));
import LoginPage from './pages/LoginPage';
import MembersPage from './pages/MembersPage';
import OnboardingPage from './pages/OnboardingPage';
import PaymentsPage from './pages/PaymentsPage';
import PlansPage from './pages/PlansPage';
import RemindersPage from './pages/RemindersPage';
// SettingsPage is owner-only and rarely opened mid-shift. Lazy-loading
// keeps the team-management code (TeamCard + invites lib + profiles lib)
// out of the main bundle so we stay under the 200 KB gz ceiling.
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
import SignupPage from './pages/SignupPage';
import StyleGuidePage from './pages/StyleGuidePage';

function RedirectIfAuthed({ children }: { children: ReactNode }) {
  const auth = useAuth();
  if (auth.status === 'authenticated') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function RootIndex() {
  const auth = useAuth();
  if (auth.status === 'loading') return null;
  // Authenticated visitors skip the marketing page and land straight in
  // the app -- if they have a session, they're not the audience for the
  // pitch. Unauthenticated visitors see <LandingPage> (Step 15.1) so the
  // first impression at `/` is product, not a bare login form.
  if (auth.status === 'authenticated') {
    return <Navigate to="/dashboard" replace />;
  }
  return (
    <Suspense fallback={null}>
      <LandingPage />
    </Suspense>
  );
}

// Combines ProtectedRoute + AppShell as a single Outlet host so authenticated
// routes don't have to re-wrap themselves. ProtectedRoute renders children;
// AppShell renders <Outlet/> from the router context, so the route tree below
// hydrates into AppShell's main area.
function ProtectedAppShell() {
  return (
    <ProtectedRoute>
      <AppShell />
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={350}>
        <ToastProvider>
          <BrowserRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
            <AuthProvider>
              <Routes>
              <Route path="/" element={<RootIndex />} />
              <Route
                path="/login"
                element={
                  <RedirectIfAuthed>
                    <LoginPage />
                  </RedirectIfAuthed>
                }
              />
              <Route
                path="/signup"
                element={
                  <RedirectIfAuthed>
                    <SignupPage />
                  </RedirectIfAuthed>
                }
              />
              {/* Onboarding is chrome-free (decision D3 in HANDOVER 13.1):
                  it sits under ProtectedRoute for the auth + onboarding-guard
                  branching, but bypasses AppShell so there's no sidebar /
                  topbar competing with the wizard. */}
              <Route
                path="/onboarding"
                element={
                  <ProtectedRoute>
                    <OnboardingPage />
                  </ProtectedRoute>
                }
              />
              <Route element={<ProtectedAppShell />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/members" element={<MembersPage />} />
                <Route path="/plans" element={<PlansPage />} />
                {/* Payments + Settings are role-gated per CLAUDE.md §14.4.
                    Manager has no payment perms; staff + manager have no
                    settings perms. Denied users get bounced to /dashboard
                    by <RequirePermission/> -- the same surface their nav
                    menu would already have hidden the link from. */}
                <Route
                  path="/payments"
                  element={
                    <RequirePermission permission={PERMISSIONS.PaymentsViewRows}>
                      <PaymentsPage />
                    </RequirePermission>
                  }
                />
                <Route path="/reminders" element={<RemindersPage />} />
                <Route
                  path="/settings"
                  element={
                    <RequirePermission permission={PERMISSIONS.SettingsEditGym}>
                      <Suspense fallback={null}>
                        <SettingsPage />
                      </Suspense>
                    </RequirePermission>
                  }
                />
              </Route>
              <Route path="/style-guide" element={<StyleGuidePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </AuthProvider>
          </BrowserRouter>
        </ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
