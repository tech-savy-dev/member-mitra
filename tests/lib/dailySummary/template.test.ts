import { describe, expect, it } from 'vitest';

import type { GymSummary } from '../../../src/lib/dailySummary';
import {
  OWNER_DAILY_SUMMARY_TEMPLATE_NAME,
  buildOwnerDailySummaryParams,
  formatOwnerDailySummaryTemplate,
} from '../../../src/lib/dailySummary/template';

// ─── fixtures ─────────────────────────────────────────────────────────────

const ZERO_SUMMARY: GymSummary = {
  gymId: 'gym-A',
  asOfDate: '2026-05-19',
  membersJoinedToday: 0,
  paidToday: {
    count: 0,
    totalPaise: 0,
    byMethod: { razorpay: 0, cash: 0, upi: 0, other: 0 },
  },
  expiringNext7Days: 0,
  hasActivity: false,
};

function makeSummary(overrides: Partial<GymSummary> = {}): GymSummary {
  return {
    ...ZERO_SUMMARY,
    ...overrides,
    paidToday: {
      ...ZERO_SUMMARY.paidToday,
      ...(overrides.paidToday ?? {}),
      byMethod: {
        ...ZERO_SUMMARY.paidToday.byMethod,
        ...(overrides.paidToday?.byMethod ?? {}),
      },
    },
  };
}

// Some test runners (Node 20 ICU full) emit the Unicode narrow-no-break
// space U+202F between the ₹ symbol and the digits, others emit a regular
// space. Normalize to a regular space before equality comparisons so the
// suite isn't ICU-version-dependent.
function n(s: string): string {
  return s.replace(/[  ]/g, ' ');
}

// ─── buildOwnerDailySummaryParams ────────────────────────────────────────

describe('buildOwnerDailySummaryParams — shape', () => {
  it('returns exactly 6 parameters in the locked order', () => {
    const params = buildOwnerDailySummaryParams(ZERO_SUMMARY);
    expect(params).toHaveLength(6);
  });

  it('reflects all-zero summary as "0" / "₹0" placeholders', () => {
    const params = buildOwnerDailySummaryParams(ZERO_SUMMARY).map(n);
    expect(params).toEqual(['0', '0', '₹0', '₹0', '₹0', '0']);
  });

  it('renders zero amounts as "₹0" (not "—") even when other amounts are present', () => {
    // Only razorpay collected today -- cash line must still render "₹0",
    // not be dropped or replaced with a dash (locked decision).
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 250_000,
        byMethod: { razorpay: 250_000, cash: 0, upi: 0, other: 0 },
      },
    });
    const params = buildOwnerDailySummaryParams(summary).map(n);
    expect(params[3]).toBe('₹0'); // cash
  });
});

describe('buildOwnerDailySummaryParams — count params {{1}} {{2}} {{6}}', () => {
  it('echoes membersJoinedToday into {{1}} as a string', () => {
    const params = buildOwnerDailySummaryParams(
      makeSummary({ membersJoinedToday: 42 }),
    );
    expect(params[0]).toBe('42');
  });

  it('echoes paidToday.count into {{2}} as a string', () => {
    const params = buildOwnerDailySummaryParams(
      makeSummary({
        paidToday: {
          count: 17,
          totalPaise: 0,
          byMethod: { razorpay: 0, cash: 0, upi: 0, other: 0 },
        },
      }),
    );
    expect(params[1]).toBe('17');
  });

  it('echoes expiringNext7Days into {{6}} as a string', () => {
    const params = buildOwnerDailySummaryParams(
      makeSummary({ expiringNext7Days: 9 }),
    );
    expect(params[5]).toBe('9');
  });
});

describe('buildOwnerDailySummaryParams — INR formatting', () => {
  it('formats whole rupees with Indian grouping under 1 lakh', () => {
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 1_500_00, // ₹1,500
        byMethod: { razorpay: 1_500_00, cash: 0, upi: 0, other: 0 },
      },
    });
    expect(n(buildOwnerDailySummaryParams(summary)[2])).toBe('₹1,500');
  });

  it('applies lakh grouping for 1,00,000 and above (en-IN locale)', () => {
    // 1 lakh in paise. en-IN groups as 1,00,000 NOT 100,000 -- this pins the
    // CLAUDE.md §8 Indian-first locale decision.
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 1_00_000_00,
        byMethod: { razorpay: 1_00_000_00, cash: 0, upi: 0, other: 0 },
      },
    });
    expect(n(buildOwnerDailySummaryParams(summary)[2])).toBe('₹1,00,000');
  });

  it('applies crore grouping for 1,00,00,000 and above', () => {
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 1_00_00_000_00,
        byMethod: { razorpay: 1_00_00_000_00, cash: 0, upi: 0, other: 0 },
      },
    });
    expect(n(buildOwnerDailySummaryParams(summary)[2])).toBe('₹1,00,00,000');
  });

  it('rounds sub-rupee paise residue to the nearest whole rupee', () => {
    // 150_050 paise → 1500.5 rupees → 1501 (round half away from zero).
    // Guards against a hand-inserted historical row rendering as "₹1,500.50".
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 150_050,
        byMethod: { razorpay: 150_050, cash: 0, upi: 0, other: 0 },
      },
    });
    expect(n(buildOwnerDailySummaryParams(summary)[2])).toBe('₹1,501');
  });
});

describe('buildOwnerDailySummaryParams — cash vs. online split ({{4}} / {{5}})', () => {
  it('puts cash collection in {{4}} and razorpay+upi in {{5}}', () => {
    const summary = makeSummary({
      paidToday: {
        count: 4,
        totalPaise: 500_000,
        byMethod: {
          razorpay: 150_000, // online
          upi: 50_000,       // online
          cash: 300_000,     // cash
          other: 0,
        },
      },
    });
    const params = buildOwnerDailySummaryParams(summary).map(n);
    expect(params[3]).toBe('₹3,000'); // cash
    expect(params[4]).toBe('₹2,000'); // online = razorpay 1500 + upi 500
  });

  it('reports {{5}} = razorpay alone when upi is zero', () => {
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 250_000,
        byMethod: { razorpay: 250_000, upi: 0, cash: 0, other: 0 },
      },
    });
    expect(n(buildOwnerDailySummaryParams(summary)[4])).toBe('₹2,500');
  });

  it('reports {{5}} = upi alone when razorpay is zero', () => {
    const summary = makeSummary({
      paidToday: {
        count: 1,
        totalPaise: 80_000,
        byMethod: { razorpay: 0, upi: 80_000, cash: 0, other: 0 },
      },
    });
    expect(n(buildOwnerDailySummaryParams(summary)[4])).toBe('₹800');
  });

  it("does NOT include 'other' in {{5}} online (locked decision)", () => {
    // 'other' bucket is intentionally dropped from V1's 6-param report.
    // It still contributes to {{3}} totalPaise (the authoritative line) so
    // the owner can reconcile, but it must not falsely inflate "online".
    const summary = makeSummary({
      paidToday: {
        count: 3,
        totalPaise: 300_000,
        byMethod: {
          razorpay: 100_000,
          upi: 50_000,
          cash: 50_000,
          other: 100_000, // legacy / null-method row
        },
      },
    });
    const params = buildOwnerDailySummaryParams(summary).map(n);
    expect(params[2]).toBe('₹3,000'); // total (includes 'other')
    expect(params[3]).toBe('₹500');   // cash
    expect(params[4]).toBe('₹1,500'); // online = razorpay 1000 + upi 500 ONLY
  });

  it('total {{3}} may exceed cash {{4}} + online {{5}} when other > 0 (intentional)', () => {
    // Pins the documented invariant: {{3}} is the authoritative "what came in",
    // {{4}} + {{5}} is the breakdown of recognized methods. Their difference
    // is the 'other' bucket -- the operator should never see {{3}} < {{4}}+{{5}}.
    const summary = makeSummary({
      paidToday: {
        count: 4,
        totalPaise: 1_000_00,
        byMethod: {
          razorpay: 300_00,
          upi: 100_00,
          cash: 400_00,
          other: 200_00,
        },
      },
    });
    const params = buildOwnerDailySummaryParams(summary);
    const parsePaise = (rendered: string): number => {
      // strip ₹ / spaces / commas / non-digit, then *100 since template
      // already rounded to whole rupees.
      return Number(rendered.replace(/[^\d]/g, '')) * 100;
    };
    const total = parsePaise(params[2]);
    const cash = parsePaise(params[3]);
    const online = parsePaise(params[4]);
    expect(total).toBeGreaterThanOrEqual(cash + online);
    expect(total - cash - online).toBe(200_00); // exactly the 'other' bucket
  });
});

// ─── formatOwnerDailySummaryTemplate ─────────────────────────────────────

describe('formatOwnerDailySummaryTemplate', () => {
  it('exposes the locked AiSensy campaign name', () => {
    expect(OWNER_DAILY_SUMMARY_TEMPLATE_NAME).toBe('owner_daily_summary');
  });

  it('returns a MessageTemplate with name + 6 parameters', () => {
    const tmpl = formatOwnerDailySummaryTemplate(ZERO_SUMMARY);
    expect(tmpl.name).toBe(OWNER_DAILY_SUMMARY_TEMPLATE_NAME);
    expect(tmpl.parameters).toHaveLength(6);
  });

  it('parameters match buildOwnerDailySummaryParams output verbatim', () => {
    const summary = makeSummary({
      membersJoinedToday: 2,
      paidToday: {
        count: 5,
        totalPaise: 12_500_00,
        byMethod: {
          razorpay: 8_000_00,
          upi: 1_500_00,
          cash: 3_000_00,
          other: 0,
        },
      },
      expiringNext7Days: 3,
    });
    const tmpl = formatOwnerDailySummaryTemplate(summary);
    const direct = buildOwnerDailySummaryParams(summary);
    expect(tmpl.parameters).toEqual(direct);
  });

  it('end-to-end happy path renders the locked example from the handover', () => {
    // Mirrors the worked example in HANDOVER.md "Sub-step 10.1.b — Goal":
    //   {{1}} "2"        new members today
    //   {{2}} "5"        payments count today
    //   {{3}} "₹12,500"  total collected
    //   {{4}} "₹3,000"   cash
    //   {{5}} "₹9,500"   online (razorpay 8000 + upi 1500)
    //   {{6}} "3"        expiring next 7 days
    const summary = makeSummary({
      membersJoinedToday: 2,
      paidToday: {
        count: 5,
        totalPaise: 12_500_00,
        byMethod: {
          razorpay: 8_000_00,
          upi: 1_500_00,
          cash: 3_000_00,
          other: 0,
        },
      },
      expiringNext7Days: 3,
    });
    const params = formatOwnerDailySummaryTemplate(summary).parameters.map(n);
    expect(params).toEqual(['2', '5', '₹12,500', '₹3,000', '₹9,500', '3']);
  });
});
