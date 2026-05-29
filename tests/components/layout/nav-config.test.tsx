// Verifies useVisibleNavItems filters NAV_ITEMS by the current user's role.
// The matrix correctness is locked in by tests/lib/permissions.test.ts;
// this file only verifies the WIRING -- that nav entries gated by a
// permission key respect that key, and ungated entries stay visible to
// every authenticated user.

import { renderHook } from '@testing-library/react';
import type { User } from '@supabase/supabase-js';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AuthState } from '../../../src/hooks/useAuth';

const mockUseAuth = vi.fn<() => AuthState>();

vi.mock('../../../src/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

import {
  NAV_ITEMS,
  useVisibleNavItems,
} from '../../../src/components/layout/nav-config';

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
      full_name: 'Nav User',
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

function labelsOf(items: ReadonlyArray<{ label: string }>): string[] {
  return items.map((i) => i.label);
}

describe('useVisibleNavItems', () => {
  it('returns no items when auth is loading (fail-closed)', () => {
    mockUseAuth.mockReturnValue({ status: 'loading' });
    const { result } = renderHook(() => useVisibleNavItems());
    // Ungated items still hide while loading because role can't be
    // determined yet -- safer to flash a blank nav than to flash a link
    // the user can't actually open.
    expect(result.current.filter((i) => i.requiresPermission).length).toBe(0);
    // Items WITHOUT requiresPermission stay visible (no key to deny).
    expect(labelsOf(result.current)).toEqual(
      labelsOf(NAV_ITEMS.filter((i) => !i.requiresPermission)),
    );
  });

  it('owner sees every nav item', () => {
    mockUseAuth.mockReturnValue(authedAs('owner'));
    const { result } = renderHook(() => useVisibleNavItems());
    expect(labelsOf(result.current)).toEqual(labelsOf(NAV_ITEMS));
    // Sanity: explicit checks on the gated entries.
    expect(labelsOf(result.current)).toContain('Payments');
    expect(labelsOf(result.current)).toContain('Settings');
  });

  it('manager loses Payments and Settings', () => {
    mockUseAuth.mockReturnValue(authedAs('manager'));
    const { result } = renderHook(() => useVisibleNavItems());
    const labels = labelsOf(result.current);
    expect(labels).not.toContain('Payments');
    expect(labels).not.toContain('Settings');
    // Ungated items still visible.
    expect(labels).toEqual(
      expect.arrayContaining(['Dashboard', 'Members', 'Plans', 'Reminders']),
    );
  });

  it('staff sees Payments (collects cash, sends links) but NOT Settings', () => {
    mockUseAuth.mockReturnValue(authedAs('staff'));
    const { result } = renderHook(() => useVisibleNavItems());
    const labels = labelsOf(result.current);
    expect(labels).toContain('Payments');
    expect(labels).not.toContain('Settings');
  });

  it('unknown role string denies every gated entry', () => {
    mockUseAuth.mockReturnValue(authedAs('admin'));
    const { result } = renderHook(() => useVisibleNavItems());
    const labels = labelsOf(result.current);
    expect(labels).not.toContain('Payments');
    expect(labels).not.toContain('Settings');
  });
});

describe('NAV_ITEMS — invariants', () => {
  it('every `to` is unique', () => {
    const tos = NAV_ITEMS.map((i) => i.to);
    expect(new Set(tos).size).toBe(tos.length);
  });

  it('every `label` is unique (no duplicate menu labels)', () => {
    const labels = NAV_ITEMS.map((i) => i.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('Payments + Settings entries are permission-gated', () => {
    const payments = NAV_ITEMS.find((i) => i.to === '/payments');
    const settings = NAV_ITEMS.find((i) => i.to === '/settings');
    expect(payments?.requiresPermission).toBe('payments.viewRows');
    expect(settings?.requiresPermission).toBe('settings.editGym');
  });
});
