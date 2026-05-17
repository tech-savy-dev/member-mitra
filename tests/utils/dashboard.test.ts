import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '../../src/types/models';
import {
  deriveKpis,
  monthlyMemberGrowth,
  paymentMethodBreakdown,
} from '../../src/utils/dashboard';

// deriveKpis -> computeMemberStatus -> daysFromToday uses new Date() under
// the hood, so we pin today (matching todayYMD inputs below) to keep these
// pure-function tests deterministic.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

function makeMember(overrides: Partial<Member>): Member {
  return {
    id: 'm-1',
    gym_id: 'g-1',
    name: 'Test',
    phone: '+919820014523',
    email: null,
    joined_on: '2026-01-01',
    plan_id: null,
    current_expiry_date: null,
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('deriveKpis', () => {
  it('returns zeros for an empty list', () => {
    expect(deriveKpis([], '2026-05-15', 7)).toEqual({ activeCount: 0, expiringCount: 0 });
  });

  it('counts derived-active and expiring-within-window in a single pass', () => {
    // Today = 2026-05-15, window = [2026-05-15, 2026-05-22].
    const members: Member[] = [
      // future expiry -> active; today -> expiring
      makeMember({ id: '1', current_expiry_date: '2026-05-15', status: 'active' }),
      // future expiry -> active; today+7 -> expiring (boundary)
      makeMember({ id: '2', current_expiry_date: '2026-05-22', status: 'active' }),
      // future expiry -> active; today+8 -> NOT expiring (day after window)
      makeMember({ id: '3', current_expiry_date: '2026-05-23', status: 'active' }),
      // past expiry -> derived expired (not active, not expiring)
      makeMember({ id: '4', current_expiry_date: '2026-05-14', status: 'active' }),
      // paused -> never active, never expiring
      makeMember({ id: '5', current_expiry_date: '2026-05-18', status: 'paused' }),
      // null expiry, stored active -> active, not expiring
      makeMember({ id: '6', current_expiry_date: null, status: 'active' }),
    ];
    expect(deriveKpis(members, '2026-05-15', 7)).toEqual({
      activeCount: 4, // ids 1, 2, 3, 6
      expiringCount: 2, // ids 1, 2
    });
  });

  it('respects a custom expiringWindowDays parameter (e.g., for the reminder cron)', () => {
    const members: Member[] = [
      makeMember({ id: '1', current_expiry_date: '2026-05-15', status: 'active' }),
      makeMember({ id: '2', current_expiry_date: '2026-05-22', status: 'active' }),
      makeMember({ id: '3', current_expiry_date: '2026-05-29', status: 'active' }),
    ];
    // days=14 -> window is [2026-05-15, 2026-05-29] inclusive -> all three
    expect(deriveKpis(members, '2026-05-15', 14).expiringCount).toBe(3);
    // days=0 -> only today
    expect(deriveKpis(members, '2026-05-15', 0).expiringCount).toBe(1);
  });
});

describe('monthlyMemberGrowth', () => {
  it('returns an empty array when todayYMD is malformed', () => {
    expect(monthlyMemberGrowth([], 'not-a-date')).toEqual([]);
  });

  it('returns 6 buckets ending in todayYMD\'s month, oldest -> newest', () => {
    const result = monthlyMemberGrowth([], '2026-05-15');
    expect(result).toHaveLength(6);
    expect(result.map((b) => b.key)).toEqual([
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
    ]);
    expect(result.map((b) => b.month)).toEqual(['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May']);
  });

  it('crosses year boundaries cleanly (Jan today)', () => {
    const result = monthlyMemberGrowth([], '2026-01-10');
    expect(result.map((b) => b.key)).toEqual([
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
    ]);
  });

  it('produces cumulative totals -- each bucket >= the previous', () => {
    const members: Pick<Member, 'joined_on'>[] = [
      { joined_on: '2025-12-15' }, // dec bucket onward
      { joined_on: '2026-02-10' }, // feb onward
      { joined_on: '2026-02-20' }, // feb onward
      { joined_on: '2026-05-01' }, // may onward
    ];
    const result = monthlyMemberGrowth(members, '2026-05-15');
    expect(result.map((b) => b.total)).toEqual([1, 1, 3, 3, 3, 4]);
  });

  it('counts members who joined before the window in every bucket', () => {
    const members: Pick<Member, 'joined_on'>[] = [
      { joined_on: '2024-06-01' }, // way before -> in every bucket
      { joined_on: '2025-08-01' }, // also before the 2025-12 start
    ];
    const result = monthlyMemberGrowth(members, '2026-05-15');
    // Every bucket should include both legacy members.
    expect(result.every((b) => b.total === 2)).toBe(true);
  });

  it('ignores members with NULL or malformed joined_on', () => {
    const members: Pick<Member, 'joined_on'>[] = [
      // The Member type forbids null, but the snapshot is the authority --
      // assert defensive behavior anyway.
      { joined_on: null as unknown as string },
      { joined_on: 'oops' as unknown as string },
      { joined_on: '2026-03-01' },
    ];
    const result = monthlyMemberGrowth(members, '2026-05-15');
    // Only the third member is counted; totals = [0, 0, 0, 1, 1, 1].
    expect(result.map((b) => b.total)).toEqual([0, 0, 0, 1, 1, 1]);
  });
});

describe('paymentMethodBreakdown', () => {
  it('returns three slices summing to 100 (placeholder until Step 7)', () => {
    const slices = paymentMethodBreakdown();
    expect(slices).toHaveLength(3);
    expect(slices.map((s) => s.method)).toEqual(['UPI', 'Cash', 'Card']);
    expect(slices.reduce((acc, s) => acc + s.value, 0)).toBe(100);
  });
});
