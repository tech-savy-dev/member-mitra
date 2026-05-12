import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import AppShell from './components/layout/AppShell';
import ProtectedRoute from './components/ProtectedRoute';
import { ThemeProvider } from './components/ThemeProvider';
import { ToastProvider, TooltipProvider } from './components/ui';
import { AuthProvider, useAuth } from './hooks/useAuth';
import DashboardPage from './pages/DashboardPage';
import LoginPage from './pages/LoginPage';
import MembersPage from './pages/MembersPage';
import PaymentsPage from './pages/PaymentsPage';
import PlansPage from './pages/PlansPage';
import RemindersPage from './pages/RemindersPage';
import SettingsPage from './pages/SettingsPage';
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
  return (
    <Navigate
      to={auth.status === 'authenticated' ? '/dashboard' : '/login'}
      replace
    />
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
              <Route element={<ProtectedAppShell />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/members" element={<MembersPage />} />
                <Route path="/plans" element={<PlansPage />} />
                <Route path="/payments" element={<PaymentsPage />} />
                <Route path="/reminders" element={<RemindersPage />} />
                <Route path="/settings" element={<SettingsPage />} />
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
