import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '../../src/types/models';
import { computeMemberStatus } from '../../src/utils/members';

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
