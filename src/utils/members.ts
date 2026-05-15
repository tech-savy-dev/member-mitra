// Domain logic for members that doesn't belong in the lib (which is dumb CRUD)
// and doesn't belong in the UI (which would duplicate it across the list,
// dashboard KPI, and reminder cron).

import type { Member, MemberStatus } from '../types/models';
import { daysFromToday } from './date';

// Status the UI should display, derived from current_expiry_date + the stored
// status column. The DB column only flips when the daily cron (Step 5) runs --
// so without this, a member whose plan lapsed at 23:00 yesterday still shows
// "Active" all morning. CLAUDE.md §5.4 "Member with expired plan → status
// updates correctly".
//
// Rules:
//   - stored 'paused'  → 'paused' (manual hold; expiry is irrelevant)
//   - no expiry yet    → 'active' if stored 'active', else stored status
//   - expiry in past   → 'expired' (overrides stored 'active')
//   - expiry in future → 'active'
export function computeMemberStatus(member: Member): MemberStatus {
  if (member.status === 'paused') return 'paused';
  const days = daysFromToday(member.current_expiry_date);
  if (days === null) {
    return member.status === 'active' ? 'active' : (member.status as MemberStatus);
  }
  if (days < 0) return 'expired';
  return 'active';
}
