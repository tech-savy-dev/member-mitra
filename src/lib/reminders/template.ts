// Format a Member-shaped row into a vendor-neutral MessageTemplate. The
// template name (AiSensy "campaignName") must already exist in the AiSensy
// dashboard with two ordered parameters: {{1}} = recipient name, {{2}} =
// expiry date in DD/MM/YYYY. Keep this single source of truth -- the cron
// must not interpolate WhatsApp body text in code (CLAUDE.md §7 + AiSensy
// rejects unapproved bodies).
//
// Pure function. Date formatting matches formatDateIN() in src/utils/date.ts
// (DD/MM/YYYY, Indian display per CLAUDE.md §3.3). We don't import from
// utils to keep this file Deno-portable -- the edge function will bundle it
// without pulling in the rest of the dashboard utility tree.

import type { MessageTemplate } from '../messaging/index.ts';

export const REMINDER_TEMPLATE_NAME = 'membership_expiry_reminder';

export type ReminderRow = {
  name: string;
  current_expiry_date: string;
};

export function formatReminderTemplate(row: ReminderRow): MessageTemplate {
  return {
    name: REMINDER_TEMPLATE_NAME,
    parameters: [row.name, formatExpiryDDMMYYYY(row.current_expiry_date)],
  };
}

// YYYY-MM-DD → DD/MM/YYYY. Returns the input untouched if it isn't the
// expected shape so a malformed date still renders something rather than
// crashing the cron mid-batch.
function formatExpiryDDMMYYYY(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  const [, y, mo, d] = m;
  return `${d}/${mo}/${y}`;
}
