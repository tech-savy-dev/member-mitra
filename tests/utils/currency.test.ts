import { describe, expect, it } from 'vitest';
import { formatINR } from '../../src/utils/currency';

describe('formatINR', () => {
  it('formats whole rupees with the rupee symbol', () => {
    expect(formatINR(1500)).toBe('₹1,500');
  });

  it('uses Indian comma grouping at the lakh boundary', () => {
    expect(formatINR(100000)).toBe('₹1,00,000');
  });

  it('uses Indian comma grouping at the crore boundary', () => {
    // 1,20,00,000 = 1 crore 20 lakh
    expect(formatINR(12000000)).toBe('₹1,20,00,000');
  });

  it('handles zero (free trial)', () => {
    expect(formatINR(0)).toBe('₹0');
  });

  it('returns em-dash for non-finite input', () => {
    expect(formatINR(NaN)).toBe('—');
    expect(formatINR(Infinity)).toBe('—');
  });
});
