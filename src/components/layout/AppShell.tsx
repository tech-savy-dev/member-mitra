// Authenticated app shell. Sidebar on desktop, TopBar always, and a main
// region that hands a constrained-height viewport to <PageShell>.
//
// Layout contract:
//   - Root: h-screen (exactly the viewport, never grows)
//   - main: flex-1 + overflow-hidden -- the page must NOT push the window
//     scroll. Internal scrolling happens inside <PageShell>'s body slot.
//   - Inner wrapper: h-full + flex flex-col so pages can use flex-1 + min-h-0
//     to claim the remaining height for their scrollable bodies.
//
// Pages that haven't migrated to PageShell yet still render correctly --
// their content just won't scroll separately (it'll be clipped if it
// overflows). The migration covers every page in the same pass.

import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import InstallPrompt from '../pwa/InstallPrompt';

export default function AppShell() {
  return (
    <div className="flex h-screen bg-stone-50 text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
      <Sidebar className="hidden lg:flex" />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="min-h-0 flex-1 overflow-hidden">
          <div className="mx-auto flex h-full w-full max-w-6xl flex-col px-4 pt-6 sm:px-6 sm:pt-8">
            <Outlet />
          </div>
        </main>
        {/* PWA install CTA. Renders nothing until the browser fires
            `beforeinstallprompt`, so the layout cost is zero pre-install. */}
        <div className="mx-auto w-full max-w-6xl px-4 pb-3 empty:hidden sm:px-6">
          <InstallPrompt />
        </div>
      </div>
    </div>
  );
}
