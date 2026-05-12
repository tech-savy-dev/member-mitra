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

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Build-order step where this module ships, for "coming soon" hints. */
  ship?: number;
};

export const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: Home, ship: 4 },
  { to: '/members', label: 'Members', icon: Users, ship: 2 },
  { to: '/plans', label: 'Plans', icon: CreditCard, ship: 3 },
  { to: '/payments', label: 'Payments', icon: IndianRupee, ship: 7 },
  { to: '/reminders', label: 'Reminders', icon: Bell, ship: 5 },
  { to: '/settings', label: 'Settings', icon: Settings },
];
