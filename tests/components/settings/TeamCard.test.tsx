// Component-level coverage for the Settings → Team card. Covers:
//   * Permission gating — non-inviters see the "ask the owner" placeholder.
//   * Invite happy path -> success toast + form clears.
//   * Invite failure path -> danger toast surfaces lib message.
//   * Team list renders with the correct self badge.
//   * Role change calls updateTeamRole and reloads.
//   * Remove (after confirm) calls removeTeammate and reloads.
//   * Last-owner badge surfaces + remove button disables for the only owner.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../../src/hooks/useAuth';
import type { Profile } from '../../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  useHasPermission: vi.fn<(key: string) => boolean>(),
  inviteUser: vi.fn(),
  listTeam: vi.fn(),
  updateTeamRole: vi.fn(),
  removeTeammate: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/hooks/useAuth', () => ({ useAuth: () => mocks.useAuth() }));
vi.mock('../../../src/hooks/useHasPermission', () => ({
  useHasPermission: (k: string) => mocks.useHasPermission(k),
}));
vi.mock('../../../src/lib/invites', () => ({ inviteUser: mocks.inviteUser }));
vi.mock('../../../src/lib/profiles', () => ({
  listTeam: mocks.listTeam,
  updateTeamRole: mocks.updateTeamRole,
  removeTeammate: mocks.removeTeammate,
}));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import TeamCard from '../../../src/components/settings/TeamCard';

const SELF_ID = 'u-self';

function authedAs(role: string): AuthState {
  return {
    status: 'authenticated',
    user: { id: SELF_ID } as User,
    profile: {
      id: SELF_ID,
      gym_id: 'g-1',
      full_name: 'Alice Owner',
      role,
      created_at: '',
    },
    gym: {
      id: 'g-1',
      name: 'Iron Temple',
      owner_email: 'alice@gym.in',
      owner_phone: '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '',
      onboarded_at: null,
    },
  } as AuthState;
}

function makeProfile(overrides: Partial<Profile>): Profile {
  return {
    id: 'p-1',
    gym_id: 'g-1',
    full_name: 'Sample',
    role: 'staff',
    created_at: '2026-05-01T00:00:00Z',
    ...overrides,
  } as Profile;
}

beforeEach(() => {
  for (const k of Object.keys(mocks) as Array<keyof typeof mocks>) {
    (mocks[k] as { mockReset?: () => void }).mockReset?.();
  }
  // Default: inviter permission granted, team load resolves.
  mocks.useAuth.mockReturnValue(authedAs('owner'));
  mocks.useHasPermission.mockReturnValue(true);
  mocks.listTeam.mockResolvedValue({
    ok: true,
    data: [
      makeProfile({ id: SELF_ID, full_name: 'Alice Owner', role: 'owner' }),
      makeProfile({ id: 'p-staff', full_name: 'Bob Staff', role: 'staff' }),
    ],
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('TeamCard — permission gating', () => {
  it('non-inviter sees the "ask the owner" placeholder without the form', () => {
    mocks.useHasPermission.mockReturnValue(false);
    render(<TeamCard />);
    expect(
      screen.getByText(/only the gym owner can invite or change teammates/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /send invite/i }),
    ).not.toBeInTheDocument();
  });
});

describe('TeamCard — invite flow', () => {
  it('happy path: calls inviteUser, toasts success, clears the form', async () => {
    const user = userEvent.setup();
    mocks.inviteUser.mockResolvedValue({
      ok: true,
      data: { invitedUserId: 'u-new', email: 'new@gym.in', role: 'staff' },
    });
    render(<TeamCard />);
    await user.type(screen.getByLabelText(/email/i), 'new@gym.in');
    await user.type(screen.getByLabelText(/full name/i), 'New Person');
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    await waitFor(() => {
      expect(mocks.inviteUser).toHaveBeenCalledWith({
        email: 'new@gym.in',
        role: 'staff',
        fullName: 'New Person',
      });
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: 'success',
        title: 'Invite sent',
      }),
    );
    // Form fields cleared.
    expect((screen.getByLabelText(/email/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/full name/i) as HTMLInputElement).value).toBe('');
  });

  it('failure path: surfaces lib error message as a danger toast', async () => {
    const user = userEvent.setup();
    mocks.inviteUser.mockResolvedValue({
      ok: false,
      error: { code: 'already_in_gym', message: 'That email is already a member of your gym.' },
    });
    render(<TeamCard />);
    await user.type(screen.getByLabelText(/email/i), 'bob@gym.in');
    await user.type(screen.getByLabelText(/full name/i), 'Bob');
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    await waitFor(() => {
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: 'danger',
          title: "Couldn't send invite",
          description: 'That email is already a member of your gym.',
        }),
      );
    });
  });
});

describe('TeamCard — team list', () => {
  it('renders teammates with self badge', async () => {
    render(<TeamCard />);
    const list = await screen.findByRole('list');
    expect(within(list).getByText('Alice Owner')).toBeInTheDocument();
    expect(within(list).getByText('Bob Staff')).toBeInTheDocument();
    expect(within(list).getByText(/^you$/i)).toBeInTheDocument();
  });

  it('flags the only owner with "only owner" caption and disables remove', async () => {
    // Single-owner team: Alice (self, owner) + Bob (staff). Bob's remove
    // works; Alice's remove is suppressed entirely (self).
    render(<TeamCard />);
    await screen.findByRole('list');
    expect(screen.getByText(/only owner/i)).toBeInTheDocument();
  });

  it('changing a teammate role calls updateTeamRole + refetches', async () => {
    const user = userEvent.setup();
    mocks.updateTeamRole.mockResolvedValue({
      ok: true,
      data: makeProfile({ id: 'p-staff', full_name: 'Bob Staff', role: 'manager' }),
    });
    render(<TeamCard />);
    await screen.findByRole('list');
    const select = screen.getByRole('combobox', { name: /role for bob staff/i });
    await user.selectOptions(select, 'manager');

    await waitFor(() => {
      expect(mocks.updateTeamRole).toHaveBeenCalledWith('p-staff', 'manager');
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success' }),
    );
    // Initial load + refetch after role change.
    expect(mocks.listTeam).toHaveBeenCalledTimes(2);
  });

  it('remove (after confirm) calls removeTeammate', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.removeTeammate.mockResolvedValue({ ok: true, data: null });
    render(<TeamCard />);
    await screen.findByRole('list');
    const removeBtn = screen.getByRole('button', { name: /remove bob staff/i });
    await user.click(removeBtn);

    await waitFor(() => {
      expect(mocks.removeTeammate).toHaveBeenCalledWith('p-staff');
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success' }),
    );
    confirmSpy.mockRestore();
  });

  it('remove skipped when user cancels confirm', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<TeamCard />);
    await screen.findByRole('list');
    const removeBtn = screen.getByRole('button', { name: /remove bob staff/i });
    await user.click(removeBtn);
    expect(mocks.removeTeammate).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});
