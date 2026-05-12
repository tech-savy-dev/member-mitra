import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute';
import { ThemeProvider } from './components/ThemeProvider';
import { ToastProvider, TooltipProvider } from './components/ui';
import { useAuth } from './hooks/useAuth';
import DashboardPage from './pages/DashboardPage';
import LoginPage from './pages/LoginPage';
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

export default function App() {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={350}>
        <ToastProvider>
          <BrowserRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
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
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <DashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/style-guide" element={<StyleGuidePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
