// Sticky top app bar. On desktop: search + theme toggle + user menu.
// On mobile: hamburger + brand + user menu.

import { Bell, Search } from 'lucide-react';
import Logo from '../Logo';
import { Button, Tooltip, TooltipContent, TooltipTrigger } from '../ui';
import MobileNav from './MobileNav';
import UserMenu from './UserMenu';

export default function TopBar() {
  return (
    <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-stone-200 bg-white/80 px-4 backdrop-blur supports-[backdrop-filter]:bg-white/70 dark:border-neutral-800 dark:bg-neutral-900/80 dark:supports-[backdrop-filter]:bg-neutral-900/70 sm:px-6">
      <MobileNav />

      <div className="flex items-center gap-2 lg:hidden">
        <Logo className="h-7 w-7" />
        <span className="text-sm font-semibold tracking-tight">MemberMitra</span>
      </div>

      <div className="hidden flex-1 max-w-md lg:flex">
        <div className="relative w-full">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
            aria-hidden="true"
          />
          <input
            type="search"
            disabled
            placeholder="Search members, plans, payments…"
            className="w-full h-9 rounded-lg border border-stone-200 bg-stone-50 pl-9 pr-12 text-sm placeholder-neutral-400 focus:outline-none focus:ring-4 focus:ring-indigo-500/15 focus:border-indigo-500 disabled:cursor-not-allowed disabled:opacity-70 dark:border-neutral-800 dark:bg-neutral-950 dark:placeholder-neutral-500"
            aria-label="Search"
          />
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-0.5 rounded border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
            ⌘ K
          </kbd>
        </div>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Notifications">
              <Bell className="h-4 w-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent sideOffset={6}>Notifications</TooltipContent>
        </Tooltip>
        <UserMenu />
      </div>
    </header>
  );
}
