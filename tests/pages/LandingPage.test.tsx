// Smoke test for the marketing landing page rendered at `/` for
// unauthenticated visitors (Step 15.1). Verifies the hero copy + both
// signup/login CTAs render and point at the correct routes -- the
// conversion paths are the only behaviour worth locking in for a
// static marketing surface.

import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// ThemeToggle reads from ThemeProvider context which we don't set up
// here -- stub it to a no-op div so the test doesn't have to bring in
// the provider tree.
vi.mock('../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../src/components/ui')>(
    '../../src/components/ui',
  );
  return {
    ...actual,
    ThemeToggle: () => <div data-testid="theme-toggle-stub" />,
  };
});

import LandingPage from '../../src/pages/LandingPage';

function renderLanding() {
  return render(
    <MemoryRouter
      initialEntries={['/']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <LandingPage />
    </MemoryRouter>,
  );
}

describe('LandingPage', () => {
  it('renders the brand wordmark in the header', () => {
    renderLanding();
    const home = screen.getByRole('link', { name: /membermitra home/i });
    expect(within(home).getByText('MemberMitra')).toBeInTheDocument();
  });

  it('renders the hero headline + supporting copy', () => {
    renderLanding();
    expect(
      screen.getByRole('heading', { level: 1, name: /membership reminders/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/chases renewals on whatsapp/i),
    ).toBeInTheDocument();
  });

  it('renders the six feature cards (one per pillar)', () => {
    renderLanding();
    const list = screen.getByRole('list');
    const items = within(list).getAllByRole('listitem');
    expect(items.length).toBe(6);
    // Spot-check titles to ensure the curated order rendered.
    expect(within(list).getByRole('heading', { name: /reminders that send themselves/i })).toBeInTheDocument();
    expect(within(list).getByRole('heading', { name: /razorpay links in one tap/i })).toBeInTheDocument();
    expect(within(list).getByRole('heading', { name: /tenant-isolated by design/i })).toBeInTheDocument();
  });

  it('every signup CTA links to /signup, every sign-in CTA links to /login', () => {
    renderLanding();
    // Multiple "Get started" CTAs scatter through the page (header,
    // hero, closing). All must point to /signup.
    const signupCtas = screen.getAllByRole('link', { name: /get started/i });
    expect(signupCtas.length).toBeGreaterThan(0);
    signupCtas.forEach((cta) => expect(cta).toHaveAttribute('href', '/signup'));

    const signInCtas = screen.getAllByRole('link', { name: /sign in/i });
    expect(signInCtas.length).toBeGreaterThan(0);
    signInCtas.forEach((cta) => expect(cta).toHaveAttribute('href', '/login'));

    const aliasCta = screen.getByRole('link', {
      name: /i already have an account/i,
    });
    expect(aliasCta).toHaveAttribute('href', '/login');
  });

  it('shows the footer with the copyright wordmark', () => {
    renderLanding();
    expect(screen.getByText(/© \d{4} membermitra/i)).toBeInTheDocument();
  });
});
