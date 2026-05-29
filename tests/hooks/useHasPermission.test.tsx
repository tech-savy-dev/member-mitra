// Verifies useHasPermission's contract:
//   * Fail-closed during loading + unauthenticated states.
//   * Reads role from useAuth and dispatches through the permissions
//     registry -- so the matrix lockfile (tests/lib/permissions.test.ts)
//     is the single source of truth for HOW each role maps to keys, and
//     this file only verifies the wiring.
//   * Rejects unknown role strings via isRole narrowing.

import { renderHook } from '@testing-library/react';
import type { User } from '@supabase/supabase-js';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';

const mockUseAuth = vi.fn<() => AuthState>();

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

import { useHasPermission } from '../../src/hooks/useHasPermission';
import { PERMISSIONS } from '../../src/lib/permissions';

beforeEach(() => {
  mockUseAuth.mockReset();
});

function authedAs(role: string): AuthState {
  return {
    status: 'authenticated',
    user: { id: 'u1' } as User,
    profile: {
      id: 'u1',
      gym_id: 'g-1',
      full_name: 'Test User',
      role,
      created_at: '',
    },
    gym: {
      id: 'g-1',
      name: 'Test Gym',
      owner_email: 'a@b',
      owner_phone: '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '',
      onboarded_at: null,
    },
  } as AuthState;
}

describe('useHasPermission — fail-closed states', () => {
  it('returns false while auth is loading', () => {
    mockUseAuth.mockReturnValue({ status: 'loading' });
    const { result } = renderHook(() => useHasPermission(PERMISSIONS.MembersView));
    expect(result.current).toBe(false);
  });

  it('returns false when unauthenticated', () => {
    mockUseAuth.mockReturnValue({ status: 'unauthenticated' });
    const { result } = renderHook(() => useHasPermission(PERMISSIONS.MembersView));
    expect(result.current).toBe(false);
  });

  it('returns false when the profile role is an unknown string', () => {
    // DB CHECK keeps this from happening but the generated DB type is
    // `string` -- if a future migration accidentally widens the
    // constraint, the hook still denies rather than throwing.
    mockUseAuth.mockReturnValue(authedAs('admin'));
    const { result } = renderHook(() => useHasPermission(PERMISSIONS.MembersView));
    expect(result.current).toBe(false);
  });

  it('returns false when the profile role is an empty string', () => {
    mockUseAuth.mockReturnValue(authedAs(''));
    const { result } = renderHook(() => useHasPermission(PERMISSIONS.MembersView));
    expect(result.current).toBe(false);
  });
});

describe('useHasPermission — wiring to permissions registry', () => {
  // We don't re-verify the matrix here -- tests/lib/permissions.test.ts
  // is the lockfile for that. This block proves the HOOK delegates to
  // hasPermission correctly. A representative grant + deny per role is
  // enough to catch wiring regressions (e.g. accidentally returning the
  // inverted boolean).

  it('owner gets payments.viewTotals', () => {
    mockUseAuth.mockReturnValue(authedAs('owner'));
    const { result } = renderHook(() =>
      useHasPermission(PERMISSIONS.PaymentsViewTotals),
    );
    expect(result.current).toBe(true);
  });

  it('manager denies payments.viewTotals (never touches money)', () => {
    mockUseAuth.mockReturnValue(authedAs('manager'));
    const { result } = renderHook(() =>
      useHasPermission(PERMISSIONS.PaymentsViewTotals),
    );
    expect(result.current).toBe(false);
  });

  it('manager grants plans.edit', () => {
    mockUseAuth.mockReturnValue(authedAs('manager'));
    const { result } = renderHook(() => useHasPermission(PERMISSIONS.PlansEdit));
    expect(result.current).toBe(true);
  });

  it('staff denies plans.edit', () => {
    mockUseAuth.mockReturnValue(authedAs('staff'));
    const { result } = renderHook(() => useHasPermission(PERMISSIONS.PlansEdit));
    expect(result.current).toBe(false);
  });

  it('staff grants payments.collectCash', () => {
    mockUseAuth.mockReturnValue(authedAs('staff'));
    const { result } = renderHook(() =>
      useHasPermission(PERMISSIONS.PaymentsCollectCash),
    );
    expect(result.current).toBe(true);
  });

  it('staff denies settings.editGym', () => {
    mockUseAuth.mockReturnValue(authedAs('staff'));
    const { result } = renderHook(() =>
      useHasPermission(PERMISSIONS.SettingsEditGym),
    );
    expect(result.current).toBe(false);
  });

  it('all three roles grant dashboard.viewMemberStats', () => {
    for (const role of ['owner', 'manager', 'staff'] as const) {
      mockUseAuth.mockReturnValue(authedAs(role));
      const { result } = renderHook(() =>
        useHasPermission(PERMISSIONS.DashboardViewMemberStats),
      );
      expect(result.current).toBe(true);
    }
  });
});
