import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysFromToday, formatDateIN, todayIN } from '../../src/utils/date';

describe('formatDateIN', () => {
  it('formats a YYYY-MM-DD date as DD/MM/YYYY (no TZ rollback)', () => {
    // The classic trap: new Date('2026-05-15') parses as UTC midnight, which
    // in IST is 05:30 the SAME day -- but in negative-offset zones it's the
    // PREVIOUS day. We parse manually to avoid this. Assert the exact string.
    expect(formatDateIN('2026-05-15')).toBe('15/05/2026');
  });

  it('formats first-of-month correctly', () => {
    expect(formatDateIN('2026-01-01')).toBe('01/01/2026');
  });

  it('returns em-dash for null', () => {
    expect(formatDateIN(null)).toBe('—');
  });

  it('returns em-dash for undefined', () => {
    expect(formatDateIN(undefined)).toBe('—');
  });

  it('returns em-dash for empty string', () => {
    expect(formatDateIN('')).toBe('—');
  });

  it('returns em-dash for unparseable input', () => {
    expect(formatDateIN('not-a-date')).toBe('—');
  });

  it('formats a full ISO timestamp via IST conversion', () => {
    // 2026-05-15T18:30:00Z is 2026-05-16 00:00 IST -> the IST day wins.
    expect(formatDateIN('2026-05-15T18:30:00Z')).toBe('16/05/2026');
  });
});

describe('todayIN', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns mid-day UTC mapped to the same IST date', () => {
    // 2026-05-15 12:00 UTC = 2026-05-15 17:30 IST -> still the 15th.
    vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
    expect(todayIN()).toBe('2026-05-15');
  });

  it('rolls forward at IST midnight (19:30 UTC -> next IST day at 00:00+)', () => {
    // 2026-05-15 19:00 UTC = 2026-05-16 00:30 IST.
    vi.setSystemTime(new Date('2026-05-15T19:00:00Z'));
    expect(todayIN()).toBe('2026-05-16');
  });

  it('returns the IST date even when UTC has already rolled over (00:30 UTC -> previous IST day, 06:00 IST -> same IST day)', () => {
    // 2026-05-16 00:30 UTC = 2026-05-16 06:00 IST -> still the 16th in IST.
    vi.setSystemTime(new Date('2026-05-16T00:30:00Z'));
    expect(todayIN()).toBe('2026-05-16');
  });
});

describe('daysFromToday', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns 0 for today', () => {
    expect(daysFromToday('2026-05-15')).toBe(0);
  });

  it('returns positive for future dates', () => {
    expect(daysFromToday('2026-05-22')).toBe(7);
  });

  it('returns negative for past dates', () => {
    expect(daysFromToday('2026-05-14')).toBe(-1);
  });

  it('handles month boundaries', () => {
    expect(daysFromToday('2026-06-01')).toBe(17);
  });

  it('handles year boundaries', () => {
    expect(daysFromToday('2027-05-15')).toBe(365);
  });

  it('returns null for null input', () => {
    expect(daysFromToday(null)).toBe(null);
  });

  it('returns null for unparseable input', () => {
    expect(daysFromToday('garbage')).toBe(null);
  });
});
