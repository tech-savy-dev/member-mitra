// Shared "page failed to load" pattern. Renders the heading / message / retry
// trio that lived inline on Members, Payments, Plans, and Reminders. Each
// page used to ship a near-identical copy; pulling them into one primitive
// means the 44 px CTA floor (Step 12.2) and the role="alert" announcement
// stay consistent without per-page maintenance.
//
// Card-agnostic on purpose -- Members / Payments / Reminders embed the
// state branches inside a single outer Card, while Plans wraps each branch
// in its own Card. Consumers decide the wrapping.

import { cn } from '../../lib/cn';
import { Button } from '../ui';

type PageErrorProps = {
  title: string;
  message: string;
  onRetry: () => void;
  className?: string;
};

export default function PageError({ title, message, onRetry, className }: PageErrorProps) {
  return (
    <div className={cn('px-6 py-12 text-center', className)} role="alert">
      <h2 className="text-base font-semibold text-neutral-950 dark:text-neutral-50">
        {title}
      </h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-neutral-600 dark:text-neutral-400">
        {message}
      </p>
      <Button variant="secondary" className="mt-4" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
