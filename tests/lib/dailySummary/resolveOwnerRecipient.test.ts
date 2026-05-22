import { describe, expect, it } from 'vitest';

import {
  PLACEHOLDER_OWNER_PHONE,
  ownerRecipientFromGym,
} from '../../../src/lib/dailySummary';

// Pinning the resolver-layer mapping that turns the 0012 placeholder default
// ('+910000000000') into a null Recipient. The send-daily-summary edge
// function wires this helper into ProcessDailySummaryDeps.resolveOwnerRecipient
// so processDailySummary surfaces a 'no_recipient' SKIP -- not a failure --
// for gyms whose onboarding has not collected a real phone yet.
//
// Why this lives in vitest even though the consumer is Deno-only:
//   * The mapping is pure TS, no Supabase / Deno bindings.
//   * Without this test the magic string '+910000000000' lives only in a
//     migration comment + a Deno file the main suite doesn't typecheck. A
//     refactor that nudges the placeholder spelling has no signal until
//     production traffic.

describe('ownerRecipientFromGym', () => {
  it('exposes the placeholder constant matching the 0012 column default', () => {
    // If this assertion ever fails, the migration default and the resolver
    // disagree -- onboarded gyms would falsely SKIP or unonboarded gyms
    // would falsely SEND. Both are worse than failing fast in CI.
    expect(PLACEHOLDER_OWNER_PHONE).toBe('+910000000000');
  });

  it('returns null when owner_phone is the placeholder', () => {
    const result = ownerRecipientFromGym({
      owner_phone: PLACEHOLDER_OWNER_PHONE,
      name: 'Gym Without Onboarding',
    });
    expect(result).toBeNull();
  });

  it('returns a Recipient with phone + name when owner_phone is set', () => {
    const result = ownerRecipientFromGym({
      owner_phone: '+919876543210',
      name: 'Iron Den',
    });
    expect(result).toEqual({ phone: '+919876543210', name: 'Iron Den' });
  });

  it('passes through non-IN E.164 numbers unchanged (multi-region ready)', () => {
    // 0012 deliberately uses an E.164 CHECK rather than a +91-only CHECK so
    // the column survives the first non-IN tenant onboarding without a
    // migration. The resolver must not lock to +91 either.
    const result = ownerRecipientFromGym({
      owner_phone: '+14155551234',
      name: 'US Gym',
    });
    expect(result).toEqual({ phone: '+14155551234', name: 'US Gym' });
  });

  it('does not treat near-placeholder values as the placeholder', () => {
    // Belt-and-braces: exact-string equality, not a prefix or regex match.
    // A real number coincidentally close to the sentinel (one digit off)
    // must still resolve to a sendable Recipient.
    const result = ownerRecipientFromGym({
      owner_phone: '+910000000001',
      name: 'Edge Case Gym',
    });
    expect(result).toEqual({ phone: '+910000000001', name: 'Edge Case Gym' });
  });
});
