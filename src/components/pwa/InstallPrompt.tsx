// AppShell footer CTA: surfaces "Install MemberMitra" once Chrome /
// Edge / Samsung Internet fires the `beforeinstallprompt` event.
//
// Lifecycle:
//   1. Browser fires `beforeinstallprompt` -> we capture + stash the event.
//   2. CTA renders (unless already standalone or dismissed this session).
//   3. User clicks Install -> we call event.prompt() and await userChoice.
//   4. Either outcome clears the deferred event so the CTA disappears.
//      Browsers won't refire `beforeinstallprompt` in the same session, so
//      this is effectively one-shot per page load.
//
// iOS Safari never fires `beforeinstallprompt` -- the install path there
// is "Add to Home Screen" via the share sheet. Not surfaced in v1.

import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { Button } from '../ui/Button';
import { cn } from '../../lib/cn';

// Chrome's BeforeInstallPromptEvent isn't in lib.dom yet (proposal stage).
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

const DISMISS_KEY = 'mm.installPrompt.dismissed';

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // display-mode: standalone covers Chrome/Edge installed PWA; navigator.standalone
  // covers iOS Safari home-screen launches.
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone);
}

export default function InstallPrompt({ className }: { className?: string }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    if (typeof window === 'undefined') return;
    if (window.sessionStorage?.getItem(DISMISS_KEY) === '1') {
      setDismissed(true);
      return;
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setDeferred(null);

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (dismissed || !deferred) return null;

  const handleInstall = async () => {
    try {
      await deferred.prompt();
      await deferred.userChoice;
    } finally {
      setDeferred(null);
    }
  };

  const handleDismiss = () => {
    window.sessionStorage?.setItem(DISMISS_KEY, '1');
    setDismissed(true);
    setDeferred(null);
  };

  return (
    <div
      role="region"
      aria-label="Install MemberMitra"
      className={cn(
        'pointer-events-auto flex items-center gap-3 rounded-xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-amber-50 p-3 shadow-sm dark:border-indigo-900/40 dark:from-indigo-950/40 dark:via-neutral-950 dark:to-amber-950/30',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-400 via-indigo-500 to-indigo-700 text-white shadow-sm"
      >
        <Download className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
          Install MemberMitra
        </p>
        <p className="truncate text-xs text-neutral-600 dark:text-neutral-400">
          Add to your home screen for one-tap access.
        </p>
      </div>
      <Button size="sm" variant="primary" onClick={handleInstall}>
        Install
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={handleDismiss}
        aria-label="Dismiss install prompt"
        className="h-8 w-8"
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
