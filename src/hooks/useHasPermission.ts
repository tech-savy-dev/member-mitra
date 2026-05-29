// THE UI-side enforcement primitive for V1 RBAC. CLAUDE.md §14.2 rule 3:
// every gate in pages / components / hooks MUST call this hook -- direct
// reads of `profile.role` are a bug because they bypass the permissions
// registry (src/lib/permissions.ts) and break the V1.1 swap to DB-backed
// roles (CLAUDE.md §15).
//
// Behavior:
//
//   * Returns `false` while auth is still loading and while the user is
//     unauthenticated. The hook fail-closes -- a flash of permission
//     denial during load is far better than a flash of forbidden UI.
//   * Returns `false` if the stored role string fails the `isRole`
//     narrowing. The DB CHECK constraint (migration 0016) keeps roles
//     in {owner, manager, staff} but the generated database.ts types
//     `role` as `string`, so we re-validate at the hook boundary.
//   * Otherwise delegates to `hasPermission` so the hook and the lib
//     stay byte-identical in their grant logic.
//
// Server-side enforcement (RLS via `has_permission()`) is the source of
// truth -- this hook is for UX. Removing a UI gate must NEVER grant
// access the RLS policy denies.

import { useAuth } from './useAuth';
import {
  hasPermission,
  isRole,
  type PermissionKey,
} from '../lib/permissions';

export function useHasPermission(key: PermissionKey): boolean {
  const auth = useAuth();
  if (auth.status !== 'authenticated') return false;
  const role = auth.profile.role;
  if (!isRole(role)) return false;
  return hasPermission(role, key);
}
