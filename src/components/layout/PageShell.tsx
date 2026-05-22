// Per-page layout primitive: a sticky header zone + a scrollable body zone.
// Used by every authenticated page so the page header + KPI strip stay pinned
// while only the data feed scrolls.
//
// Why a primitive: AppShell sets `h-screen` + `overflow-hidden` on <main>, so
// pages have a fixed-height parent. Without a coordinated layout, the page's
// content would simply clip. PageShell formalises the contract: header in a
// `shrink-0` slot, body in a `flex-1 min-h-0 overflow-y-auto` slot. `min-h-0`
// is critical -- flex items refuse to shrink below their content's intrinsic
// size by default, which would defeat the overflow.
//
// Behaves gracefully in tests too: when the parent has no constrained height
// (JSDOM standalone renders), the flex sizing degrades to natural flow --
// header + body both render and tests' getByText / waitFor still work.
//
// Usage:
//   <PageShell
//     header={
//       <>
//         <PageHeader title="Payments" description="..." />
//         <KpiStrip />
//       </>
//     }
//   >
//     <Card>...activity feed (this scrolls)...</Card>
//   </PageShell>

import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

type Props = {
  header: ReactNode;
  children: ReactNode;
  // Optional escape hatch for pages that genuinely want the body to grow with
  // content (no inner scroll). Defaults to `true` -- only PageShell-aware
  // pages opt into the scroll model.
  scrollableBody?: boolean;
  // Optional extra classes on the body wrapper -- pages can tune padding.
  bodyClassName?: string;
};

export default function PageShell({
  header,
  children,
  scrollableBody = true,
  bodyClassName,
}: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 pb-4">{header}</div>
      <div
        className={cn(
          'flex-1 min-h-0',
          scrollableBody && 'overflow-y-auto',
          // Pull padding inward so the scrollbar sits at the page edge, not
          // inside the content. Also restore the bottom gutter that the
          // outer AppShell wrapper used to provide before we removed py-* from
          // it.
          'pb-8',
          bodyClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
