// Desktop sidebar (lg+). Brand at top, nav in the middle, build-order footer at bottom.

import { NavLink } from 'react-router-dom';
import Logo from '../Logo';
import { cn } from '../../lib/cn';
import { NAV_ITEMS } from './nav-config';

type SidebarProps = {
  className?: string;
};

export default function Sidebar({ className }: SidebarProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className={cn(
        'flex w-60 shrink-0 flex-col border-r border-stone-200 bg-white dark:border-neutral-800 dark:bg-neutral-900',
        className,
      )}
    >
      <div className="flex h-16 items-center gap-2 px-5 border-b border-stone-200 dark:border-neutral-800">
        <Logo className="h-8 w-8" />
        <span className="text-base font-semibold tracking-tight">MemberMitra</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        <ul className="flex flex-col gap-0.5">
          {NAV_ITEMS.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors duration-150 ease-standard',
                    isActive
                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                      : 'text-neutral-700 hover:bg-stone-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-50',
                  )
                }
              >
                <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </div>

      <div className="border-t border-stone-200 px-5 py-4 dark:border-neutral-800">
        <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          v0.1.0 · Step 1 shipped
        </p>
      </div>
    </nav>
  );
}
