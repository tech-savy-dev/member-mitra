// Desktop sidebar (lg+). Brand at top with collapse toggle, nav in the middle, version footer.
// Each nav item uses an h-8 w-8 rounded-lg icon tile that echoes the MemberMitra logo —
// the active state mirrors the logo's indigo gradient so the brand mark and the active row
// share the same visual language. Hover flashes a saffron icon stroke (warm anticipation)
// before the indigo confirm on click. Active row carries a 3 px gradient stripe at its
// left edge. Labels fade with a synchronized max-width + opacity transition when collapsing.
// Collapse state persists in localStorage.

import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import Logo from '../Logo';
import { cn } from '../../lib/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui';
import { useVisibleNavItems } from './nav-config';

type SidebarProps = {
  className?: string;
};

const STORAGE_KEY = 'mm.sidebarCollapsed';

function readInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const TILE_BASE =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-all duration-200 ease-standard';

// Idle bg neutral, anticipatory hover bg indigo, icon stroke flashes amber on hover
// for a warm "about to click" moment that contrasts with the indigo "selected" state.
const TILE_INACTIVE =
  'bg-stone-100 text-neutral-600 group-hover:bg-indigo-100 group-hover:text-amber-600 dark:bg-neutral-800 dark:text-neutral-400 dark:group-hover:bg-indigo-950 dark:group-hover:text-amber-400';

// Mirrors Logo.tsx gradient (#818cf8 → #6366f1 → #4338ca) so the active nav tile
// and brand mark share the same visual identity.
const TILE_ACTIVE =
  'bg-gradient-to-br from-indigo-400 via-indigo-500 to-indigo-700 text-white shadow-sm shadow-indigo-500/30';

// Fade-and-slide for labels so collapsing doesn't snap text away.
const FADE_LABEL = 'overflow-hidden whitespace-nowrap transition-[max-width,opacity] duration-200 ease-standard';

export default function Sidebar({ className }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);
  const items = useVisibleNavItems();

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      // storage unavailable (private mode / quota) — state stays in memory only
    }
  }, [collapsed]);

  const toggleButton = (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 transition-all duration-200 ease-standard hover:bg-stone-100 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/15 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-indigo-300"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      </TooltipContent>
    </Tooltip>
  );

  return (
    <nav
      aria-label="Primary navigation"
      data-collapsed={collapsed ? 'true' : 'false'}
      className={cn(
        'flex shrink-0 flex-col border-r border-stone-200 bg-white transition-[width] duration-200 ease-standard dark:border-neutral-800 dark:bg-neutral-900',
        collapsed ? 'w-[72px]' : 'w-64',
        className,
      )}
    >
      {/* Brand row — logo always present; wordmark + toggle live alongside when expanded. */}
      <div
        className={cn(
          'flex h-16 items-center border-b border-stone-200 dark:border-neutral-800',
          collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-4',
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Logo className="h-8 w-8 shrink-0" />
          <span
            aria-hidden={collapsed ? 'true' : undefined}
            className={cn(
              'text-base font-semibold tracking-tight',
              FADE_LABEL,
              collapsed ? 'max-w-0 opacity-0' : 'max-w-[160px] opacity-100',
            )}
          >
            MemberMitra
          </span>
        </div>
        {!collapsed && toggleButton}
      </div>

      {/* Collapsed: toggle gets its own slim rail row directly under the brand. */}
      {collapsed && (
        <div className="flex h-10 items-center justify-center border-b border-stone-200 dark:border-neutral-800">
          {toggleButton}
        </div>
      )}

      <div
        className={cn(
          'flex-1 overflow-y-auto overflow-x-hidden',
          collapsed ? 'px-2 py-4' : 'px-3 py-4',
        )}
      >
        {!collapsed && (
          <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-neutral-400 dark:text-neutral-500">
            Workspace
          </p>
        )}

        <ul className="flex flex-col gap-1">
          {items.map((item) => {
            const link = (
              <NavLink
                to={item.to}
                aria-label={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center rounded-lg text-sm font-medium transition-all duration-200 ease-standard',
                    collapsed ? 'h-10 w-full justify-center' : 'gap-3 px-2 py-1.5',
                    isActive
                      ? cn(
                          'text-indigo-700 dark:text-indigo-200',
                          !collapsed && 'bg-indigo-50/70 font-semibold dark:bg-indigo-950/40',
                        )
                      : 'text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-neutral-50',
                    !collapsed && 'hover:bg-stone-50 dark:hover:bg-neutral-800/60',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {/* Left-edge gradient stripe — only on active row in expanded mode.
                        Mirrors the tile gradient for a tight visual handshake. */}
                    {isActive && !collapsed && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-1 left-0 w-[3px] rounded-r-full bg-gradient-to-b from-indigo-400 via-indigo-500 to-indigo-700"
                      />
                    )}
                    <span className={cn(TILE_BASE, isActive ? TILE_ACTIVE : TILE_INACTIVE)}>
                      <item.icon className="h-4 w-4" aria-hidden="true" strokeWidth={2.25} />
                    </span>
                    <span
                      aria-hidden={collapsed ? 'true' : undefined}
                      className={cn(
                        FADE_LABEL,
                        'truncate',
                        collapsed ? 'max-w-0 opacity-0' : 'max-w-[180px] opacity-100',
                      )}
                    >
                      {item.label}
                    </span>
                  </>
                )}
              </NavLink>
            );

            return (
              <li key={item.to}>
                {collapsed ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    <TooltipContent side="right" sideOffset={8}>
                      {item.label}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  link
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {!collapsed && (
        <div className="border-t border-stone-200 px-5 py-4 dark:border-neutral-800">
          <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            v0.1.0 · Step 1 shipped
          </p>
        </div>
      )}
    </nav>
  );
}
