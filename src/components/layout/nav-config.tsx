// Single source of truth for app navigation. Used by Sidebar, MobileNav, and
// any future breadcrumb/title lookups. When you add a new page, register it here
// once -- both desktop and mobile nav update automatically.

import {
  Bell,
  CreditCard,
  Home,
  IndianRupee,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import {
  PERMISSIONS,
  hasPermission,
  isRole,
  type PermissionKey,
} from '../../lib/permissions';

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Build-order step where this module ships, for "coming soon" hints. */
  ship?: number;
  /**
   * Permission key gating visibility of this nav entry. If set, the entry
   * only renders for roles that grant the key (per CLAUDE.md §14.4). Items
   * without a `requiresPermission` are visible to every authenticated user
   * -- they typically correspond to surfaces all three roles share
   * (Dashboard, Members, Plans, Reminders).
   */
  requiresPermission?: PermissionKey;
};

export const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: Home, ship: 4 },
  { to: '/members', label: 'Members', icon: Users, ship: 2 },
  { to: '/plans', label: 'Plans', icon: CreditCard, ship: 3 },
  // Payments is hidden from manager -- they never touch money (CLAUDE.md
  // §14.1). Staff still sees it (collect cash + send links + view individual
  // rows for receipt lookup), and the `payments.viewTotals` aggregates are
  // gated separately inside PaymentsPage itself.
  {
    to: '/payments',
    label: 'Payments',
    icon: IndianRupee,
    ship: 7,
    requiresPermission: PERMISSIONS.PaymentsViewRows,
  },
  { to: '/reminders', label: 'Reminders', icon: Bell, ship: 5 },
  // Settings is owner-only in V1. Manager and staff have no settings to
  // edit (no gym rename, no invites, no owner-phone change). The UserMenu
  // still hosts sign-out so non-owners aren't trapped without a logout.
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    requiresPermission: PERMISSIONS.SettingsEditGym,
  },
];

// Returns the subset of NAV_ITEMS visible to the current user. Sidebar +
// MobileNav both call this so the desktop and mobile chrome stay in lockstep.
// Implemented as a custom hook (uses useAuth) but uses the pure
// `hasPermission` function in the .filter, so we don't violate the rules of
// hooks by calling useHasPermission per item.
export function useVisibleNavItems(): NavItem[] {
  const auth = useAuth();
  const role =
    auth.status === 'authenticated' && isRole(auth.profile.role)
      ? auth.profile.role
      : null;
  return NAV_ITEMS.filter(
    (item) => !item.requiresPermission || hasPermission(role, item.requiresPermission),
  );
}
