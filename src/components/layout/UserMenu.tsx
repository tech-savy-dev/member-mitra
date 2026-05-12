// Profile dropdown in the top bar. Shows gym + owner identity, theme submenu,
// and sign-out.

import { ChevronDown, LogOut, Monitor, Moon, Settings as SettingsIcon, Sun } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../ThemeProvider';
import {
  Avatar,
  AvatarFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  initialsFromName,
} from '../ui';
import { signOut } from '../../lib/auth';
import { useAuth } from '../../hooks/useAuth';
import type { ThemeMode } from '../../styles/theme';

const themeLabels: Record<ThemeMode, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

export default function UserMenu() {
  const auth = useAuth();
  const { mode, setMode } = useTheme();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  if (auth.status !== 'authenticated') return null;

  async function handleSignOut() {
    setSigningOut(true);
    await signOut();
    navigate('/login', { replace: true });
  }

  const fullName = auth.profile.full_name;
  const gymName = auth.gym.name;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-sm font-medium text-neutral-700 transition-colors hover:bg-stone-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/30 dark:text-neutral-300 dark:hover:bg-neutral-800"
        aria-label="Open user menu"
      >
        <Avatar className="h-8 w-8">
          <AvatarFallback className="bg-indigo-600 text-xs text-white">
            {initialsFromName(fullName)}
          </AvatarFallback>
        </Avatar>
        <ChevronDown className="hidden h-3.5 w-3.5 text-neutral-500 lg:inline-block" aria-hidden="true" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="min-w-60">
        <div className="px-2.5 py-2">
          <p className="text-sm font-semibold tracking-tight text-neutral-950 dark:text-neutral-50 truncate">
            {gymName}
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{fullName}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/settings')}>
          <SettingsIcon className="h-4 w-4" aria-hidden="true" />
          Settings
        </DropdownMenuItem>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {mode === 'light' && <Sun className="h-4 w-4" aria-hidden="true" />}
            {mode === 'dark' && <Moon className="h-4 w-4" aria-hidden="true" />}
            {mode === 'system' && <Monitor className="h-4 w-4" aria-hidden="true" />}
            Theme · {themeLabels[mode]}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuLabel>Color theme</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={mode}
              onValueChange={(v) => setMode(v as ThemeMode)}
            >
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSeparator />
        <DropdownMenuItem
          destructive
          onSelect={(e) => {
            // Keep menu open until sign-out promise resolves.
            e.preventDefault();
            void handleSignOut();
          }}
          disabled={signingOut}
          aria-busy={signingOut || undefined}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
