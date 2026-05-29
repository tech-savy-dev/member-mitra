// Route-level permission gate. Composes underneath ProtectedRoute (which
// handles auth + onboarding) and above the page component. If the current
// user lacks the named permission key, the gate replaces the route with a
// redirect to /dashboard (the universal landing surface every role can
// reach).
//
// Why redirect to /dashboard rather than render a 403:
//
//   * The nav menu hides routes the user can't reach (CLAUDE.md §14.4
//     enforcement layer 1). A 403 page would mostly fire from manual
//     URL nav (typed-in-bar, bookmark, deep link in a stale email) --
//     bouncing them to the home surface is friendlier than a wall.
//   * If a manager bookmarks /payments before getting demoted, the
//     redirect quietly recovers without surfacing the demotion.
//   * Deep-linking from external systems (e.g. a future "open this
//     receipt" email link) keeps working for permitted roles and
//     gracefully degrades for denied ones.
//
// Server-side enforcement (RLS via has_permission) remains the source
// of truth -- removing or bypassing this gate doesn't grant data
// access that the RLS policy denies (CLAUDE.md §14.2 rule 5).

import { Navigate } from 'react-router-dom';
import { useHasPermission } from '../hooks/useHasPermission';
import type { PermissionKey } from '../lib/permissions';
import type { ReactNode } from 'react';

type RequirePermissionProps = {
  permission: PermissionKey;
  /** Where to send denied users. Defaults to /dashboard. */
  fallback?: string;
  children: ReactNode;
};

export default function RequirePermission({
  permission,
  fallback = '/dashboard',
  children,
}: RequirePermissionProps) {
  const allowed = useHasPermission(permission);
  if (!allowed) return <Navigate to={fallback} replace />;
  return <>{children}</>;
}
