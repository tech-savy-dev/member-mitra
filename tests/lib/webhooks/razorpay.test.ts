import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addDaysYMD,
  istTodayYMD,
  PAYMENT_LINK_PAID_EVENT,
  pickLaterYMD,
  processRazorpayWebhook,
  type PaymentLookup,
  type ProcessRazorpayWebhookDeps,
} from '../../../src/lib/webhooks/razorpay';

const LINK_ID = 'plink_TEST';
const PROVIDER_PAYMENT_ID = 'pay_TEST';
const PAYMENT_ID = 'pay-row-1';
const MEMBER_ID = 'mem-1';
const PLAN_ID = 'plan-monthly';

// Fixed clock: 2026-05-15 09:00:00 UTC → 14:30:00 IST → today = 2026-05-15.
const FIXED_NOW = () => new Date(Date.UTC(2026, 4, 15, 9, 0, 0));
const TODAY_IST = '2026-05-15';

function paymentLookup(overrides: Partial<PaymentLookup> = {}): PaymentLookup {
  return {
    id: PAYMENT_ID,
    status: 'pending',
    member_id: MEMBER_ID,
    plan_id: PLAN_ID,
    plan_duration_days: 30,
    member_current_expiry_date: '2026-05-20', // ahead of today
    ...overrides,
  };
}

function paidEvent(overrides: Record<string, unknown> = {}) {
  return {
    event: PAYMENT_LINK_PAID_EVENT,
    payload: {
      payment_link: { entity: { id: LINK_ID, status: 'paid' } },
      payment: { entity: { id: PROVIDER_PAYMENT_ID, amount: 150000 } },
    },
    ...overrides,
  };
}

type DepOverrides = Partial<ProcessRazorpayWebhookDeps>;
function makeDeps(overrides: DepOverrides = {}): {
  deps: ProcessRazorpayWebhookDeps;
  findPaymentByLinkId: ReturnType<typeof vi.fn>;
  applyPaymentPaid: ReturnType<typeof vi.fn>;
} {
  const deps: ProcessRazorpayWebhookDeps = {
    now: FIXED_NOW,
    findPaymentByLinkId: vi.fn(async () => paymentLookup()),
    applyPaymentPaid: vi.fn(async () => undefined),
    ...overrides,
  };
  return {
    deps,
    findPaymentByLinkId: deps.findPaymentByLinkId as ReturnType<typeof vi.fn>,
    applyPaymentPaid: deps.applyPaymentPaid as ReturnType<typeof vi.fn>,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─── pure helpers ──────────────────────────────────────────────────────────

describe('istTodayYMD', () => {
  it('returns YYYY-MM-DD in Asia/Kolkata', () => {
    // 2026-05-15 09:00 UTC = 14:30 IST → 2026-05-15
    expect(istTodayYMD(new Date(Date.UTC(2026, 4, 15, 9, 0, 0)))).toBe('2026-05-15');
  });

  it('rolls forward when UTC midnight crosses into IST', () => {
    // 2026-05-31 19:30 UTC = 2026-06-01 01:00 IST → 2026-06-01
    expect(istTodayYMD(new Date(Date.UTC(2026, 4, 31, 19, 30, 0)))).toBe('2026-06-01');
  });
});

describe('pickLaterYMD', () => {
  it('returns the fallback when the first arg is null/undefined', () => {
    expect(pickLaterYMD(null, '2026-05-15')).toBe('2026-05-15');
    expect(pickLaterYMD(undefined, '2026-05-15')).toBe('2026-05-15');
  });

  it('returns the later of the two YYYY-MM-DD strings', () => {
    expect(pickLaterYMD('2026-05-20', '2026-05-15')).toBe('2026-05-20');
    expect(pickLaterYMD('2026-05-10', '2026-05-15')).toBe('2026-05-15');
    expect(pickLaterYMD('2026-05-15', '2026-05-15')).toBe('2026-05-15');
  });
});

describe('addDaysYMD', () => {
  it('adds days within a month', () => {
    expect(addDaysYMD('2026-05-15', 30)).toBe('2026-06-14');
  });

  it('rolls across year boundaries', () => {
    expect(addDaysYMD('2026-12-20', 30)).toBe('2027-01-19');
  });

  it('treats a 0-day extension as a no-op', () => {
    expect(addDaysYMD('2026-05-15', 0)).toBe('2026-05-15');
  });
});

// ─── orchestrator: input validation ───────────────────────────────────────

describe('processRazorpayWebhook — input validation', () => {
  it('rejects a non-object event', async () => {
    const { deps, findPaymentByLinkId } = makeDeps();
    const r = await processRazorpayWebhook(deps, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('invalid_payload');
    expect(findPaymentByLinkId).not.toHaveBeenCalled();
  });

  it('rejects an event missing payment_link.entity.id', async () => {
    const { deps, findPaymentByLinkId } = makeDeps();
    const r = await processRazorpayWebhook(deps, {
      event: PAYMENT_LINK_PAID_EVENT,
      payload: {
        payment_link: { entity: {} },
        payment: { entity: { id: PROVIDER_PAYMENT_ID } },
      },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('invalid_payload');
    expect(findPaymentByLinkId).not.toHaveBeenCalled();
  });

  it('rejects an event missing payment.entity.id', async () => {
    const { deps, findPaymentByLinkId } = makeDeps();
    const r = await processRazorpayWebhook(deps, {
      event: PAYMENT_LINK_PAID_EVENT,
      payload: {
        payment_link: { entity: { id: LINK_ID } },
        payment: { entity: {} },
      },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('invalid_payload');
    expect(findPaymentByLinkId).not.toHaveBeenCalled();
  });
});

// ─── orchestrator: event routing ──────────────────────────────────────────

describe('processRazorpayWebhook — event routing', () => {
  it('acks (ignored_event) for unsupported events without touching deps', async () => {
    const { deps, findPaymentByLinkId, applyPaymentPaid } = makeDeps();
    const r = await processRazorpayWebhook(deps, {
      event: 'payment_link.expired',
      payload: { payment_link: { entity: { id: LINK_ID } } },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.code).toBe('ignored_event');
      if (r.code === 'ignored_event') expect(r.event).toBe('payment_link.expired');
    }
    expect(findPaymentByLinkId).not.toHaveBeenCalled();
    expect(applyPaymentPaid).not.toHaveBeenCalled();
  });

  it('acks (ignored_event) even when `event` field is missing', async () => {
    const { deps, applyPaymentPaid } = makeDeps();
    const r = await processRazorpayWebhook(deps, { payload: {} });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.code).toBe('ignored_event');
    expect(applyPaymentPaid).not.toHaveBeenCalled();
  });
});

// ─── orchestrator: happy path ─────────────────────────────────────────────

describe('processRazorpayWebhook — happy path (current_expiry_date >= today)', () => {
  it('applies the payment, extends from the existing future expiry, and surfaces the new date', async () => {
    const { deps, findPaymentByLinkId, applyPaymentPaid } = makeDeps();

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.code).toBe('applied');
    if (r.code !== 'applied') return;
    expect(r.paymentId).toBe(PAYMENT_ID);
    expect(r.providerPaymentId).toBe(PROVIDER_PAYMENT_ID);
    expect(r.paidOn).toBe(TODAY_IST);
    // current_expiry_date 2026-05-20 > today 2026-05-15 → extend from 2026-05-20 + 30 = 2026-06-19
    expect(r.newExpiryDate).toBe('2026-06-19');

    expect(findPaymentByLinkId).toHaveBeenCalledTimes(1);
    expect(findPaymentByLinkId).toHaveBeenCalledWith(LINK_ID);
    expect(applyPaymentPaid).toHaveBeenCalledTimes(1);
    expect(applyPaymentPaid).toHaveBeenCalledWith({
      paymentId: PAYMENT_ID,
      providerPaymentId: PROVIDER_PAYMENT_ID,
      paidOn: TODAY_IST,
      newExpiryDate: '2026-06-19',
    });
  });
});

describe('processRazorpayWebhook — expiry math when current_expiry_date < today', () => {
  it('extends from today, not the stale past expiry', async () => {
    const { deps, applyPaymentPaid } = makeDeps({
      findPaymentByLinkId: vi.fn(async () =>
        paymentLookup({
          member_current_expiry_date: '2026-04-10', // a month before today
        }),
      ),
    });

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(true);
    if (!r.ok || r.code !== 'applied') return;
    // today 2026-05-15 + 30 days = 2026-06-14
    expect(r.newExpiryDate).toBe('2026-06-14');
    expect(applyPaymentPaid).toHaveBeenCalledTimes(1);
    expect(applyPaymentPaid).toHaveBeenCalledWith(
      expect.objectContaining({ newExpiryDate: '2026-06-14' }),
    );
  });

  it('extends from today when the member has never been assigned an expiry', async () => {
    const { deps, applyPaymentPaid } = makeDeps({
      findPaymentByLinkId: vi.fn(async () =>
        paymentLookup({ member_current_expiry_date: null }),
      ),
    });

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(true);
    if (!r.ok || r.code !== 'applied') return;
    expect(r.newExpiryDate).toBe('2026-06-14');
    expect(applyPaymentPaid).toHaveBeenCalledTimes(1);
  });
});

// ─── orchestrator: idempotency ────────────────────────────────────────────

describe('processRazorpayWebhook — idempotency', () => {
  it('returns code=idempotent and does not call applyPaymentPaid when the row is already paid', async () => {
    const { deps, applyPaymentPaid } = makeDeps({
      findPaymentByLinkId: vi.fn(async () => paymentLookup({ status: 'paid' })),
    });

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.code).toBe('idempotent');
    if (r.code === 'idempotent') expect(r.paymentId).toBe(PAYMENT_ID);
    expect(applyPaymentPaid).not.toHaveBeenCalled();
  });
});

// ─── orchestrator: error paths ─────────────────────────────────────────────

describe('processRazorpayWebhook — payment not found', () => {
  it('returns payment_not_found and does not call applyPaymentPaid', async () => {
    const { deps, applyPaymentPaid } = makeDeps({
      findPaymentByLinkId: vi.fn(async () => null),
    });

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('payment_not_found');
      expect(r.message).toContain(LINK_ID);
    }
    expect(applyPaymentPaid).not.toHaveBeenCalled();
  });
});

describe('processRazorpayWebhook — plan deleted out from under us', () => {
  it('returns plan_missing when plan_id is null (ON DELETE SET NULL race)', async () => {
    const { deps, applyPaymentPaid } = makeDeps({
      findPaymentByLinkId: vi.fn(async () =>
        paymentLookup({ plan_id: null, plan_duration_days: null }),
      ),
    });

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('plan_missing');
    expect(applyPaymentPaid).not.toHaveBeenCalled();
  });

  it('returns plan_missing when duration_days is null even if plan_id is present', async () => {
    const { deps, applyPaymentPaid } = makeDeps({
      findPaymentByLinkId: vi.fn(async () =>
        paymentLookup({ plan_duration_days: null }),
      ),
    });

    const r = await processRazorpayWebhook(deps, paidEvent());

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('plan_missing');
    expect(applyPaymentPaid).not.toHaveBeenCalled();
  });
});
