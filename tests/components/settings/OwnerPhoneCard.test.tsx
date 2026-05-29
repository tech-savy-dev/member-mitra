import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Gym } from '../../../src/types/models';

const mocks = vi.hoisted(() => ({
  updateOwnerPhone: vi.fn(),
  refreshAuth: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/gym', () => ({
  updateOwnerPhone: mocks.updateOwnerPhone,
}));

vi.mock('../../../src/hooks/useAuth', () => ({
  useRefreshAuth: () => mocks.refreshAuth,
}));

vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return {
    ...actual,
    useToast: () => ({ toast: mocks.toast }),
  };
});

import OwnerPhoneCard from '../../../src/components/settings/OwnerPhoneCard';
import { PLACEHOLDER_OWNER_PHONE } from '../../../src/lib/dailySummary/resolveOwnerRecipient';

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

beforeEach(() => {
  mocks.updateOwnerPhone.mockReset();
  mocks.refreshAuth.mockReset();
  mocks.refreshAuth.mockResolvedValue(undefined);
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('OwnerPhoneCard — render', () => {
  it('renders the current phone formatted for India when one is set', () => {
    render(<OwnerPhoneCard gym={gymRow({ owner_phone: '+919820014523' })} />);
    expect(screen.getByText('+91 98200 14523')).toBeInTheDocument();
  });

  it('pre-fills the input with the current phone when one is set', () => {
    render(<OwnerPhoneCard gym={gymRow({ owner_phone: '+919820014523' })} />);
    const input = screen.getByLabelText(/new number/i) as HTMLInputElement;
    expect(input.value).toBe('+919820014523');
  });

  it('shows a "Not set" hint and empty input when owner_phone is the placeholder', () => {
    render(<OwnerPhoneCard gym={gymRow({ owner_phone: PLACEHOLDER_OWNER_PHONE })} />);
    expect(screen.getByTestId('owner-phone-current')).toHaveTextContent(/not set/i);
    const input = screen.getByLabelText(/new number/i) as HTMLInputElement;
    expect(input.value).toBe('');
  });

  it('keeps Save disabled while the input is empty (placeholder case)', () => {
    render(<OwnerPhoneCard gym={gymRow({ owner_phone: PLACEHOLDER_OWNER_PHONE })} />);
    expect(screen.getByRole('button', { name: /save phone/i })).toBeDisabled();
  });
});

describe('OwnerPhoneCard — submit', () => {
  it('calls updateOwnerPhone with the gym id and entered number, refreshes auth on success', async () => {
    const user = userEvent.setup();
    mocks.updateOwnerPhone.mockResolvedValue({
      ok: true,
      data: gymRow({ owner_phone: '+919999988888' }),
    });

    render(<OwnerPhoneCard gym={gymRow({ owner_phone: PLACEHOLDER_OWNER_PHONE })} />);
    const input = screen.getByLabelText(/new number/i);
    await user.type(input, '9999988888');
    await user.click(screen.getByRole('button', { name: /save phone/i }));

    await waitFor(() => expect(mocks.updateOwnerPhone).toHaveBeenCalledTimes(1));
    expect(mocks.updateOwnerPhone).toHaveBeenCalledWith('g-1', '9999988888');
    await waitFor(() => expect(mocks.refreshAuth).toHaveBeenCalledTimes(1));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Phone saved' }),
    );
  });

  it('surfaces an inline error and does NOT refresh auth when updateOwnerPhone fails', async () => {
    const user = userEvent.setup();
    mocks.updateOwnerPhone.mockResolvedValue({
      ok: false,
      error: { code: 'invalid_phone', message: 'Phone must be a valid international number (e.g. +91 98765 43210).' },
    });

    render(<OwnerPhoneCard gym={gymRow({ owner_phone: PLACEHOLDER_OWNER_PHONE })} />);
    const input = screen.getByLabelText(/new number/i);
    await user.type(input, 'bogus');
    await user.click(screen.getByRole('button', { name: /save phone/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/valid international number/i);
    });
    expect(mocks.refreshAuth).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
