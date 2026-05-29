// Locks in the V1 permission matrix from CLAUDE.md §14.4 line-for-line.
// If this file goes red without a matching CLAUDE.md update, the
// migration / RLS / UI gating layer is out of sync with the spec --
// fix the spec OR the matrix, not the test, until both agree.
//
// Test shape: an exhaustive (role, key) table. Every cell is asserted
// individually so a regression surfaces with the exact missing/added
// (role, key) tuple rather than as "set inequality."

import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLES,
  ROLE_PERMS,
  hasPermission,
  isRole,
  type PermissionKey,
  type Role,
} from '../../src/lib/permissions';

// The authoritative matrix. ORDER + LABELING must mirror CLAUDE.md §14.4
// so a copy-paste diff between spec and test is trivial. true = role HAS
// the key; false = role LACKS the key.
const MATRIX: ReadonlyArray<{
  key: PermissionKey;
  owner: boolean;
  manager: boolean;
  staff: boolean;
}> = [
  { key: PERMISSIONS.DashboardViewMemberStats, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.DashboardViewExpiring, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.DashboardViewRevenue, owner: true, manager: false, staff: false },
  { key: PERMISSIONS.DashboardViewPaymentMix, owner: true, manager: false, staff: false },
  { key: PERMISSIONS.MembersView, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.MembersCreate, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.MembersEdit, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.MembersDelete, owner: true, manager: true, staff: false },
  { key: PERMISSIONS.MembersBulkImport, owner: true, manager: true, staff: false },
  { key: PERMISSIONS.PlansView, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.PlansEdit, owner: true, manager: true, staff: false },
  { key: PERMISSIONS.PaymentsViewRows, owner: true, manager: false, staff: true },
  { key: PERMISSIONS.PaymentsViewTotals, owner: true, manager: false, staff: false },
  { key: PERMISSIONS.PaymentsCollectCash, owner: true, manager: false, staff: true },
  { key: PERMISSIONS.PaymentsSendLink, owner: true, manager: false, staff: true },
  { key: PERMISSIONS.RemindersView, owner: true, manager: true, staff: true },
  { key: PERMISSIONS.SettingsEditGym, owner: true, manager: false, staff: false },
  { key: PERMISSIONS.SettingsInviteUsers, owner: true, manager: false, staff: false },
];

describe('permissions registry', () => {
  it('PERMISSIONS keys are unique', () => {
    const values = Object.values(PERMISSIONS);
    expect(new Set(values).size).toBe(values.length);
  });

  it('PERMISSIONS values follow the surface.action naming convention', () => {
    for (const value of Object.values(PERMISSIONS)) {
      expect(value).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
    }
  });

  it('ROLES is exactly the V1 fixed taxonomy', () => {
    expect([...ROLES]).toEqual(['owner', 'manager', 'staff']);
  });

  it('ROLE_PERMS has an entry for every role', () => {
    for (const role of ROLES) {
      expect(ROLE_PERMS[role]).toBeDefined();
      expect(Array.isArray(ROLE_PERMS[role])).toBe(true);
    }
  });

  it('ROLE_PERMS arrays contain no duplicates per role', () => {
    for (const role of ROLES) {
      const list = ROLE_PERMS[role];
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('ROLE_PERMS only references keys defined in PERMISSIONS', () => {
    const known = new Set<string>(Object.values(PERMISSIONS));
    for (const role of ROLES) {
      for (const key of ROLE_PERMS[role]) {
        expect(known.has(key)).toBe(true);
      }
    }
  });

  it('the matrix covers every defined permission (no orphans)', () => {
    const matrixKeys = new Set(MATRIX.map((row) => row.key));
    const registryKeys = new Set<PermissionKey>(
      Object.values(PERMISSIONS) as PermissionKey[],
    );
    // Both directions: matrix must list every registry key, and must
    // not contain stale keys that no longer exist in the registry.
    expect(matrixKeys.size).toBe(registryKeys.size);
    for (const key of registryKeys) {
      expect(matrixKeys.has(key)).toBe(true);
    }
  });
});

describe('hasPermission — matrix coverage', () => {
  // Generate an `it` per (role, key) cell so failures pinpoint the exact
  // tuple that drifted from the spec.
  for (const row of MATRIX) {
    for (const role of ROLES) {
      const expected = row[role];
      it(`${role} ${expected ? 'HAS' : 'LACKS'} ${row.key}`, () => {
        expect(hasPermission(role, row.key)).toBe(expected);
      });
    }
  }
});

describe('hasPermission — null / undefined role', () => {
  it('returns false for null role (loading auth state)', () => {
    expect(hasPermission(null, PERMISSIONS.MembersView)).toBe(false);
  });

  it('returns false for undefined role', () => {
    expect(hasPermission(undefined, PERMISSIONS.MembersView)).toBe(false);
  });

  it('null role denies even universally-granted keys', () => {
    // Sanity: dashboard.viewMemberStats is granted to ALL three roles.
    // A null/undefined role still denies -- the hook fail-closes.
    expect(hasPermission(null, PERMISSIONS.DashboardViewMemberStats)).toBe(false);
  });
});

describe('isRole', () => {
  it.each(['owner', 'manager', 'staff'] as const)(
    'narrows %s to Role',
    (value) => {
      expect(isRole(value)).toBe(true);
    },
  );

  it.each(['', 'admin', 'OWNER', 'super', 'guest'])(
    'rejects unknown role string %p',
    (value) => {
      expect(isRole(value)).toBe(false);
    },
  );

  it('rejects null', () => {
    expect(isRole(null)).toBe(false);
  });

  it('rejects undefined', () => {
    expect(isRole(undefined)).toBe(false);
  });
});

describe('cardinality sanity (catches accidental grant inflation)', () => {
  // Counts derived from §14.4 -- if the matrix changes, these update
  // alongside it. This catches "I added a key and accidentally granted
  // it to everyone" regressions.
  const expectedCount: Record<Role, number> = {
    owner: 18, // all of them
    manager: 10,
    staff: 10,
  };

  for (const role of ROLES) {
    it(`${role} has exactly ${expectedCount[role]} permissions`, () => {
      expect(ROLE_PERMS[role].length).toBe(expectedCount[role]);
    });
  }

  it('owner has every key in the registry (superset invariant)', () => {
    const all = new Set<PermissionKey>(Object.values(PERMISSIONS) as PermissionKey[]);
    const ownerSet = new Set(ROLE_PERMS.owner);
    expect(ownerSet.size).toBe(all.size);
  });

  it('manager NEVER touches money (no payments.* keys)', () => {
    const moneyKeys = Object.values(PERMISSIONS).filter((k) => k.startsWith('payments.'));
    for (const key of moneyKeys) {
      expect(hasPermission('manager', key as PermissionKey)).toBe(false);
    }
  });

  it('staff NEVER sees aggregate revenue (no payments.viewTotals, no dashboard.viewRevenue, no dashboard.viewPaymentMix)', () => {
    expect(hasPermission('staff', PERMISSIONS.PaymentsViewTotals)).toBe(false);
    expect(hasPermission('staff', PERMISSIONS.DashboardViewRevenue)).toBe(false);
    expect(hasPermission('staff', PERMISSIONS.DashboardViewPaymentMix)).toBe(false);
  });

  it('only owner can edit gym settings or invite users', () => {
    expect(hasPermission('owner', PERMISSIONS.SettingsEditGym)).toBe(true);
    expect(hasPermission('owner', PERMISSIONS.SettingsInviteUsers)).toBe(true);
    for (const role of ['manager', 'staff'] as const) {
      expect(hasPermission(role, PERMISSIONS.SettingsEditGym)).toBe(false);
      expect(hasPermission(role, PERMISSIONS.SettingsInviteUsers)).toBe(false);
    }
  });
});
