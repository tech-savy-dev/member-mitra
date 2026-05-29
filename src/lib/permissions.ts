// V1 RBAC contract -- CLAUDE.md §14.2 is the authoritative spec, this file
// is its only source of truth in code.
//
// Architecture rules this file enforces:
//
// 1. Permission keys (`PERMISSIONS`) are the contract for every gateable
//    surface. UI gates MUST call `useHasPermission(key)`; RLS policies MUST
//    call `has_permission(uid, key)` (mirrored Postgres fn in migration
//    0016). Anywhere you see `if (role === 'owner')` in the codebase is a
//    bug -- it bypasses this file and breaks the V1.1 swap to DB-backed
//    roles (CLAUDE.md §15).
//
// 2. `ROLE_PERMS` is the ONLY place that knows which role gets which keys.
//    The matrix MUST match CLAUDE.md §14.4 line-for-line. When a new
//    gateable surface is added, the PR MUST update (a) the PERMISSIONS
//    registry here, (b) the ROLE_PERMS map here, (c) the SQL mirror in
//    a new migration (so RLS picks up the key), and (d) the §14.4 matrix
//    in CLAUDE.md.
//
// 3. The hook `useHasPermission` (src/hooks/useHasPermission.ts) is the
//    sole consumer of `hasPermission` in the UI layer. Pages and
//    components do NOT import `hasPermission` directly.
//
// 4. V1 ships three fixed roles -- owner / manager / staff. V1.1
//    (CLAUDE.md §15) swaps this in-memory map for four DB tables
//    (roles, permissions, role_permissions, user_roles). Because every
//    call site uses `useHasPermission(key)`, the swap is a one-file
//    change here -- no churn in pages, components, or RLS policies.

// The full registry. Adding a new key is a CLAUDE.md §14.4 protocol
// change (see above) -- not a quiet addition. Use `PERMISSIONS.X` at call
// sites, never the bare string literal, so a typo is a TS error.
export const PERMISSIONS = {
  DashboardViewMemberStats: 'dashboard.viewMemberStats',
  DashboardViewExpiring: 'dashboard.viewExpiring',
  DashboardViewRevenue: 'dashboard.viewRevenue',
  DashboardViewPaymentMix: 'dashboard.viewPaymentMix',
  MembersView: 'members.view',
  MembersCreate: 'members.create',
  MembersEdit: 'members.edit',
  MembersDelete: 'members.delete',
  MembersBulkImport: 'members.bulkImport',
  PlansView: 'plans.view',
  PlansEdit: 'plans.edit',
  PaymentsViewRows: 'payments.viewRows',
  PaymentsViewTotals: 'payments.viewTotals',
  PaymentsCollectCash: 'payments.collectCash',
  PaymentsSendLink: 'payments.sendLink',
  RemindersView: 'reminders.view',
  SettingsEditGym: 'settings.editGym',
  SettingsInviteUsers: 'settings.inviteUsers',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

// V1 fixed role taxonomy. Mirrored by the CHECK constraint on
// public.profiles.role (migration 0016) -- DB and TS must stay in lockstep
// or signup / invite paths will land in inconsistent state.
export const ROLES = ['owner', 'manager', 'staff'] as const;
export type Role = (typeof ROLES)[number];

// Narrowing helper for the DB-stringly-typed `profiles.role` column. The
// generated database.ts types `role` as `string` because the CHECK
// constraint is opaque to `supabase gen types`. Pass DB values through
// this guard before assuming a Role.
export function isRole(value: string | null | undefined): value is Role {
  return value != null && (ROLES as ReadonlyArray<string>).includes(value);
}

// The role->keys matrix per CLAUDE.md §14.4. Keep these arrays sorted in
// the same logical order as the matrix (dashboard, members, plans,
// payments, reminders, settings) so visual diffs against the spec table
// are obvious. Manager is the "trusted ops, never touches money" role;
// staff is the "front desk cashier" role -- see §14.1 for the mental
// model that drives each assignment.
export const ROLE_PERMS: Record<Role, ReadonlyArray<PermissionKey>> = {
  owner: [
    PERMISSIONS.DashboardViewMemberStats,
    PERMISSIONS.DashboardViewExpiring,
    PERMISSIONS.DashboardViewRevenue,
    PERMISSIONS.DashboardViewPaymentMix,
    PERMISSIONS.MembersView,
    PERMISSIONS.MembersCreate,
    PERMISSIONS.MembersEdit,
    PERMISSIONS.MembersDelete,
    PERMISSIONS.MembersBulkImport,
    PERMISSIONS.PlansView,
    PERMISSIONS.PlansEdit,
    PERMISSIONS.PaymentsViewRows,
    PERMISSIONS.PaymentsViewTotals,
    PERMISSIONS.PaymentsCollectCash,
    PERMISSIONS.PaymentsSendLink,
    PERMISSIONS.RemindersView,
    PERMISSIONS.SettingsEditGym,
    PERMISSIONS.SettingsInviteUsers,
  ],
  manager: [
    PERMISSIONS.DashboardViewMemberStats,
    PERMISSIONS.DashboardViewExpiring,
    PERMISSIONS.MembersView,
    PERMISSIONS.MembersCreate,
    PERMISSIONS.MembersEdit,
    PERMISSIONS.MembersDelete,
    PERMISSIONS.MembersBulkImport,
    PERMISSIONS.PlansView,
    PERMISSIONS.PlansEdit,
    PERMISSIONS.RemindersView,
  ],
  staff: [
    PERMISSIONS.DashboardViewMemberStats,
    PERMISSIONS.DashboardViewExpiring,
    PERMISSIONS.MembersView,
    PERMISSIONS.MembersCreate,
    PERMISSIONS.MembersEdit,
    PERMISSIONS.PlansView,
    PERMISSIONS.PaymentsViewRows,
    PERMISSIONS.PaymentsCollectCash,
    PERMISSIONS.PaymentsSendLink,
    PERMISSIONS.RemindersView,
  ],
};

// Single boolean lookup. `role` accepts null/undefined so callers don't
// have to short-circuit when the auth profile is still loading -- a missing
// role always denies, never throws.
export function hasPermission(
  role: Role | null | undefined,
  key: PermissionKey,
): boolean {
  if (!role) return false;
  return ROLE_PERMS[role].includes(key);
}
