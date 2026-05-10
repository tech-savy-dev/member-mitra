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

import SignupPage from '../../src/pages/SignupPage';

function renderSignup() {
  return render(
    <MemoryRouter
      initialEntries={['/signup']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/login" element={<div>LOGIN_PAGE</div>} />
        <Route path="/dashboard" element={<div>DASHBOARD_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillValidForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/gym name/i), 'Iron Temple');
  await user.type(screen.getByLabelText(/your full name/i), 'Alice Singh');
  await user.type(screen.getByLabelText(/^email$/i), 'alice@example.com');
  await user.type(screen.getByLabelText(/^password$/i), 'correcthorse');
}

beforeEach(() => {
  mocks.signUpGymOwner.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('SignupPage', () => {
  it('renders all four fields and a submit button', () => {
    renderSignup();
    expect(screen.getByLabelText(/gym name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/your full name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^email$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create gym account/i })).toBeInTheDocument();
  });

  it('uses correct mobile-friendly input attrs (type, inputmode, autocomplete)', () => {
    renderSignup();
    const email = screen.getByLabelText(/^email$/i);
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('inputmode', 'email');
    expect(email).toHaveAttribute('autocomplete', 'email');

    const password = screen.getByLabelText(/^password$/i);
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'new-password');
  });

  it('calls signUpGymOwner with form values on submit', async () => {
    mocks.signUpGymOwner.mockResolvedValueOnce({ ok: true, data: { userId: 'u1' } });
    const user = userEvent.setup();

    renderSignup();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: /create gym account/i }));

    expect(mocks.signUpGymOwner).toHaveBeenCalledTimes(1);
    expect(mocks.signUpGymOwner).toHaveBeenCalledWith({
      email: 'alice@example.com',
      password: 'correcthorse',
      gymName: 'Iron Temple',
      fullName: 'Alice Singh',
    });
  });

  it('navigates to /dashboard on successful signup', async () => {
    mocks.signUpGymOwner.mockResolvedValueOnce({ ok: true, data: { userId: 'u1' } });
    const user = userEvent.setup();

    renderSignup();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: /create gym account/i }));

    expect(await screen.findByText('DASHBOARD_PAGE')).toBeInTheDocument();
  });

  it('renders an alert with the auth lib error message on failure', async () => {
    mocks.signUpGymOwner.mockResolvedValueOnce({
      ok: false,
      error: { code: 'email_already_registered', message: 'This email is already registered.' },
    });
    const user = userEvent.setup();

    renderSignup();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: /create gym account/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/already registered/i);
    // Stayed on signup page (no navigation).
    expect(screen.queryByText('DASHBOARD_PAGE')).not.toBeInTheDocument();
  });

  it('disables the submit button while submitting', async () => {
    let resolveSignUp: (value: { ok: boolean; data?: { userId: string } }) => void = () => {};
    mocks.signUpGymOwner.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSignUp = resolve;
        }),
    );
    const user = userEvent.setup();

    renderSignup();
    await fillValidForm(user);
    const button = screen.getByRole('button', { name: /create gym account/i });
    await user.click(button);

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');

    // Drain the pending update so the test boundary doesn't catch a late
    // setState from the navigate() call after this test returns.
    resolveSignUp({ ok: true, data: { userId: 'u1' } });
    await screen.findByText('DASHBOARD_PAGE');
  });

  it('links to the login page', () => {
    renderSignup();
    const link = screen.getByRole('link', { name: /log in/i });
    expect(link).toHaveAttribute('href', '/login');
  });
});
