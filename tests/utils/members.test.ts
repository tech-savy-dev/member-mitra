import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '../../src/types/models';
import { computeMemberStatus, isExpiringInDays } from '../../src/utils/members';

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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('computeMemberStatus', () => {
  it('honors stored "paused" regardless of expiry', () => {
    expect(
      computeMemberStatus(
        makeMember({ status: 'paused', current_expiry_date: '2026-05-20' }),
      ),
    ).toBe('paused');
  });

  it('honors stored "paused" even when expiry is in the past', () => {
    expect(
      computeMemberStatus(
        makeMember({ status: 'paused', current_expiry_date: '2026-01-01' }),
      ),
    ).toBe('paused');
  });

  it('returns "expired" when expiry is yesterday (overrides stored "active")', () => {
    expect(
      computeMemberStatus(
        makeMember({ status: 'active', current_expiry_date: '2026-05-14' }),
      ),
    ).toBe('expired');
  });

  it('returns "active" when expiry is today', () => {
    expect(
      computeMemberStatus(
        makeMember({ status: 'active', current_expiry_date: '2026-05-15' }),
      ),
    ).toBe('active');
  });

  it('returns "active" when expiry is in the future', () => {
    expect(
      computeMemberStatus(
        makeMember({ status: 'active', current_expiry_date: '2026-06-30' }),
      ),
    ).toBe('active');
  });

  it('returns "active" for a member with no expiry yet and stored "active"', () => {
    expect(
      computeMemberStatus(
        makeMember({ status: 'active', current_expiry_date: null }),
      ),
    ).toBe('active');
  });
});

describe('isExpiringInDays', () => {
  // Today (IST) is 2026-05-15 throughout this block. Pure function -- no fake
  // timers needed; we pass `todayYMD` explicitly.
  const today = '2026-05-15';

  it('returns true when expiry is today (lower boundary)', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-15' }),
        7,
        today,
      ),
    ).toBe(true);
  });

  it('returns true when expiry is tomorrow', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-16' }),
        7,
        today,
      ),
    ).toBe(true);
  });

  it('returns true on the last day of the window (today + days)', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-22' }),
        7,
        today,
      ),
    ).toBe(true);
  });

  it('returns false the day after the window (today + days + 1)', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-23' }),
        7,
        today,
      ),
    ).toBe(false);
  });

  it('returns false when expiry is in the past (already expired)', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-14' }),
        7,
        today,
      ),
    ).toBe(false);
  });

  it('returns false when current_expiry_date is NULL', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: null }),
        7,
        today,
      ),
    ).toBe(false);
  });

  it('returns false for stored "paused" members regardless of expiry', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'paused', current_expiry_date: '2026-05-16' }),
        7,
        today,
      ),
    ).toBe(false);
  });

  it('returns true for stored "expired" with a FUTURE expiry (renewal, cron lag)', () => {
    // Date is authoritative; the column lags the cron. Mirrors
    // computeMemberStatus's "expiry overrides stored status" rule.
    expect(
      isExpiringInDays(
        makeMember({ status: 'expired', current_expiry_date: '2026-05-18' }),
        7,
        today,
      ),
    ).toBe(true);
  });

  it('respects days=0: only today\'s expiries match', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-15' }),
        0,
        today,
      ),
    ).toBe(true);
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-16' }),
        0,
        today,
      ),
    ).toBe(false);
  });

  it('crosses month boundaries cleanly (CLAUDE.md §5.4 date math)', () => {
    // today = 2026-05-15, days=20 -> window through 2026-06-04
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-06-04' }),
        20,
        today,
      ),
    ).toBe(true);
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-06-05' }),
        20,
        today,
      ),
    ).toBe(false);
  });

  it('returns false when todayYMD is malformed (defensive)', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: '2026-05-16' }),
        7,
        'not-a-date',
      ),
    ).toBe(false);
  });

  it('returns false when current_expiry_date is malformed (defensive)', () => {
    expect(
      isExpiringInDays(
        makeMember({ status: 'active', current_expiry_date: 'garbage' }),
        7,
        today,
      ),
    ).toBe(false);
  });
});
