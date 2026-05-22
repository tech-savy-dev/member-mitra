// Muted-state banner for the Dashboard (Step 12.1). Surfaces when the gym's
// owner_phone is still the placeholder from migration 0012 -- the Daily
// Summary cron silently skips those gyms, so the owner has no idea their
// summary is paused. Deep-links to Settings.

import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PLACEHOLDER_OWNER_PHONE } from '../../lib/dailySummary/resolveOwnerRecipient';
import type { Gym } from '../../types/models';

type Props = {
  gym: Gym;
};

export default function OwnerPhoneBanner({ gym }: Props) {
  if (gym.owner_phone !== PLACEHOLDER_OWNER_PHONE) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900 shadow-sm dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle
          className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400"
          aria-hidden="true"
        />
        <div>
          <p className="text-sm font-semibold">Daily summary is paused</p>
          <p className="text-sm text-amber-800 dark:text-amber-300/90">
            Add your WhatsApp number so the end-of-day report can reach you.
          </p>
        </div>
      </div>
      <Link
        to="/settings"
        className="inline-flex items-center justify-center self-start rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors duration-150 ease-standard hover:bg-amber-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-500/30 dark:bg-amber-500 dark:hover:bg-amber-600 sm:self-auto"
      >
        Add phone number
      </Link>
    </div>
  );
}
