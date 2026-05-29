import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import OwnerPhoneBanner from '../../../src/components/dashboard/OwnerPhoneBanner';
import { PLACEHOLDER_OWNER_PHONE } from '../../../src/lib/dailySummary/resolveOwnerRecipient';
import type { Gym } from '../../../src/types/models';

function gymRow(overrides: Partial<Gym> = {}): Gym {
  return {
    id: 'g-1',
    name: 'Iron Temple',
    owner_email: 'a@b',
    owner_phone: '+919820014523',
    plan_type: 'free',
    country: 'IN',
    currency: 'INR',
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  } as Gym;
}

function renderWithRouter(ui: React.ReactNode) {
  return render(
    <MemoryRouter
      initialEntries={['/dashboard']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      {ui}
    </MemoryRouter>,
  );
}

describe('OwnerPhoneBanner', () => {
  it('renders nothing when owner_phone is a real number', () => {
    const { container } = renderWithRouter(
      <OwnerPhoneBanner gym={gymRow({ owner_phone: '+919820014523' })} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders the paused-summary warning when owner_phone is the placeholder', () => {
    renderWithRouter(
      <OwnerPhoneBanner gym={gymRow({ owner_phone: PLACEHOLDER_OWNER_PHONE })} />,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/daily summary is paused/i)).toBeInTheDocument();
  });

  it('deep-links the CTA to /settings', () => {
    renderWithRouter(
      <OwnerPhoneBanner gym={gymRow({ owner_phone: PLACEHOLDER_OWNER_PHONE })} />,
    );
    const link = screen.getByRole('link', { name: /add phone number/i });
    expect(link).toHaveAttribute('href', '/settings');
  });
});
