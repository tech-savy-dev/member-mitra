import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  signUpGymOwner: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('../../src/lib/auth', () => mocks);

import LoginPage from '../../src/pages/LoginPage';

function renderLogin() {
  return render(
    <MemoryRouter
      initialEntries={['/login']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<div>SIGNUP_PAGE</div>} />
        <Route path="/dashboard" element={<div>DASHBOARD_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.signIn.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('LoginPage', () => {
  it('renders email + password fields and a submit button', () => {
    renderLogin();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^log in$/i })).toBeInTheDocument();
  });

  it('uses autocomplete=current-password (not new-password)', () => {
    renderLogin();
    expect(screen.getByLabelText(/password/i)).toHaveAttribute('autocomplete', 'current-password');
  });

  it('calls signIn with form values on submit', async () => {
    mocks.signIn.mockResolvedValueOnce({ ok: true, data: { userId: 'u1' } });
    const user = userEvent.setup();

    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/password/i), 'correcthorse');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(mocks.signIn).toHaveBeenCalledTimes(1);
    expect(mocks.signIn).toHaveBeenCalledWith({
      email: 'alice@example.com',
      password: 'correcthorse',
    });
  });

  it('navigates to /dashboard on success', async () => {
    mocks.signIn.mockResolvedValueOnce({ ok: true, data: { userId: 'u1' } });
    const user = userEvent.setup();

    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/password/i), 'correcthorse');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByText('DASHBOARD_PAGE')).toBeInTheDocument();
  });

  it('shows the auth-lib error message on failure', async () => {
    mocks.signIn.mockResolvedValueOnce({
      ok: false,
      error: { code: 'invalid_credentials', message: "Email and password don't match." },
    });
    const user = userEvent.setup();

    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/password/i), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/don.?t match/i);
  });

  it('links to the signup page', () => {
    renderLogin();
    const link = screen.getByRole('link', { name: /create a gym account/i });
    expect(link).toHaveAttribute('href', '/signup');
  });
});
