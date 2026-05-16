import { describe, expect, it } from 'vitest';
import {
  formatCurrency,
  formatPhone,
  getCurrencySymbol,
} from '../../src/utils/formatters';

describe('formatCurrency', () => {
  it('formats INR with the rupee symbol and Indian comma grouping', () => {
    expect(formatCurrency(1500, 'INR')).toBe('₹1,500');
  });

  it('uses lakh grouping at the 1,00,000 boundary for INR', () => {
    expect(formatCurrency(100000, 'INR')).toBe('₹1,00,000');
  });

  it('uses crore grouping at the 1,20,00,000 boundary for INR', () => {
    expect(formatCurrency(12000000, 'INR')).toBe('₹1,20,00,000');
  });

  it('handles zero (free trial)', () => {
    expect(formatCurrency(0, 'INR')).toBe('₹0');
  });

  it('returns em-dash for non-finite input regardless of currency', () => {
    expect(formatCurrency(NaN, 'INR')).toBe('—');
    expect(formatCurrency(Infinity, 'USD')).toBe('—');
  });

  it('formats non-INR currencies via the en-US fallback locale', () => {
    // en-US grouping (no Indian lakh), $ symbol, zero fraction digits.
    expect(formatCurrency(1500, 'USD')).toBe('$1,500');
  });

  it('accepts lowercase currency codes', () => {
    expect(formatCurrency(1500, 'inr')).toBe('₹1,500');
  });
});

describe('getCurrencySymbol', () => {
  it('returns ₹ for INR', () => {
    expect(getCurrencySymbol('INR')).toBe('₹');
  });

  it('returns $ for USD', () => {
    expect(getCurrencySymbol('USD')).toBe('$');
  });

  it('is case-insensitive', () => {
    expect(getCurrencySymbol('inr')).toBe('₹');
  });
});

describe('formatPhone', () => {
  it('formats a 10-digit Indian number as +91 XXXXX XXXXX', () => {
    expect(formatPhone('9820014523', 'IN')).toBe('+91 98200 14523');
  });

  it('formats an E.164 Indian number identically', () => {
    expect(formatPhone('+919820014523', 'IN')).toBe('+91 98200 14523');
  });

  it('returns the input unchanged when it has the wrong digit count for IN', () => {
    // Surface the bad input instead of silently truncating to 5+5.
    expect(formatPhone('98200145', 'IN')).toBe('98200145');
    expect(formatPhone('+9198200145230', 'IN')).toBe('+9198200145230');
  });

  it('returns the input unchanged when the country code is unknown', () => {
    expect(formatPhone('+12025551234', 'US')).toBe('+12025551234');
  });

  it('returns empty string for empty input', () => {
    expect(formatPhone('', 'IN')).toBe('');
  });

  it('is case-insensitive on the country code', () => {
    expect(formatPhone('9820014523', 'in')).toBe('+91 98200 14523');
  });
});
