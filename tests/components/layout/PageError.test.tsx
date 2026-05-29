// Step 12.3a -- shared <PageError> primitive. The contract: render the
// title, render the message, expose a role="alert" container, and surface a
// "Try again" button that fires the supplied callback. These mirror the
// existing per-page tests (PaymentsPage, RemindersPage) so the primitive
// can drop into the others without churn.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PageError from '../../../src/components/layout/PageError';

describe('<PageError>', () => {
  it('renders the title heading', () => {
    render(<PageError title="Couldn't load members" message="x" onRetry={() => {}} />);
    expect(
      screen.getByRole('heading', { name: /couldn't load members/i, level: 2 }),
    ).toBeInTheDocument();
  });

  it('renders the message and exposes role="alert" on the container', () => {
    render(
      <PageError title="Couldn't load plans" message="network down" onRetry={() => {}} />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/network down/i);
  });

  it('calls onRetry when "Try again" is clicked', () => {
    const onRetry = vi.fn();
    render(<PageError title="Couldn't load X" message="boom" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('retry button inherits the Button md size (44 px mobile floor)', () => {
    // Sanity-check the Step 12.2 invariant: the retry CTA must stay above the
    // mobile tap-target floor. If a future PageError refactor swaps to size="sm"
    // we want this to fail.
    render(<PageError title="x" message="y" onRetry={() => {}} />);
    const btn = screen.getByRole('button', { name: /try again/i });
    expect(btn.className).toContain('h-11');
    expect(btn.className).toContain('lg:h-10');
  });
});
