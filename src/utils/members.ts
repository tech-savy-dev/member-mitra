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

// True when `member.current_expiry_date` falls in the inclusive window
// [todayYMD, todayYMD + days]. Pure function -- `todayYMD` is passed in
// (YYYY-MM-DD, gym-local) so callers control "what day is it" and tests don't
// need fake timers. Dashboard passes `todayIN()`; the reminder cron will pass
// the gym's calendar day at run time.
//
// Returns false for:
//   - stored 'paused' (manual hold; "expiring" is meaningless)
//   - NULL expiry (member has no plan yet)
//   - past expiry (already expired -- different bucket)
//   - malformed date strings on either side
//
// Stored 'expired' with a future expiry IS reported as expiring -- the date
// is authoritative; the column lags the cron. Matches computeMemberStatus.
export function isExpiringInDays(
  member: Member,
  days: number,
  todayYMD: string,
): boolean {
  if (member.status === 'paused') return false;
  if (!member.current_expiry_date) return false;

  const today = parseYMDtoUTC(todayYMD);
  const expiry = parseYMDtoUTC(member.current_expiry_date);
  if (today === null || expiry === null) return false;

  const diffDays = Math.round((expiry - today) / 86_400_000);
  return diffDays >= 0 && diffDays <= days;
}

function parseYMDtoUTC(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d));
}
