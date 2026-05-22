import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildPaymentReferenceId,
  PAYMENT_LINK_TEMPLATE_NAME,
  sendPaymentLink,
  type ExistingPaymentRow,
  type GymRow,
  type InsertOutcome,
  type MemberRow,
  type PaymentInsert,
  type PlanRow,
  type SendPaymentLinkDeps,
} from '../../src/lib/payments';
import type {
  MessagingResult,
  SentMessage,
} from '../../src/lib/messaging';
import type {
  PaymentLink,
  PaymentsResult,
} from '../../src/lib/payments/index';

const GYM_ID = 'gym-A';
const MEMBER_ID = 'mem-1';
const PLAN_ID = 'plan-monthly';
const REFERENCE_ID = `${GYM_ID}:${MEMBER_ID}:${PLAN_ID}:2026-05`;

function member(overrides: Partial<MemberRow> = {}): MemberRow {
  return {
    id: MEMBER_ID,
    gym_id: GYM_ID,
    name: 'Asha Patel',
    phone: '+919876543210',
    email: 'asha@example.com',
    ...overrides,
  };
}

function plan(overrides: Partial<PlanRow> = {}): PlanRow {
  return {
    id: PLAN_ID,
    gym_id: GYM_ID,
    name: 'Monthly',
    duration_days: 30,
    price: 1500,
    ...overrides,
  };
}

function gym(overrides: Partial<GymRow> = {}): GymRow {
  return {
    id: GYM_ID,
    currency: 'INR',
    ...overrides,
  };
}

function paymentLinkOk(overrides: Partial<PaymentLink> = {}): PaymentsResult<PaymentLink> {
  return {
    ok: true,
    data: {
      providerLinkId: 'plink_NEW',
      shortUrl: 'https://rzp.io/i/new',
      status: 'created',
      amountPaise: 150000,
      currency: 'INR',
      ...overrides,
    },
  };
}

function messageOk(): MessagingResult<SentMessage> {
  return { ok: true, data: { providerMessageId: 'wa-1' } };
}

type DepOverrides = Partial<SendPaymentLinkDeps>;

function makeDeps(overrides: DepOverrides = {}): {
  deps: SendPaymentLinkDeps;
  fetchMember: ReturnType<typeof vi.fn>;
  fetchPlan: ReturnType<typeof vi.fn>;
  fetchGym: ReturnType<typeof vi.fn>;
  findExistingPayment: ReturnType<typeof vi.fn>;
  insertPayment: ReturnType<typeof vi.fn>;
  generatePaymentLink: ReturnType<typeof vi.fn>;
  sendMessage: ReturnType<typeof vi.fn>;
} {
  // Fixed clock: 2026-05-15 09:00:00 UTC → 14:30:00 IST → YYYY-MM = 2026-05.
  // Aligns with REFERENCE_ID above; tests can override with `now`.
  const fixedNow = () => new Date(Date.UTC(2026, 4, 15, 9, 0, 0));

  const deps: SendPaymentLinkDeps = {
    paymentsEnv: { driver: 'stub' },
    messagingEnv: { driver: 'stub' },
    now: fixedNow,
    fetchMember: vi.fn(async () => member()),
    fetchPlan: vi.fn(async () => plan()),
    fetchGym: vi.fn(async () => gym()),
    findExistingPayment: vi.fn(async () => null as ExistingPaymentRow | null),
    insertPayment: vi.fn(async (_input: PaymentInsert): Promise<InsertOutcome> => ({
      ok: true,
      id: 'pay-NEW',
    })),
    generatePaymentLink: vi.fn(async () => paymentLinkOk()),
    sendMessage: vi.fn(async () => messageOk()),
    ...overrides,
  };
  return {
    deps,
    fetchMember: deps.fetchMember as ReturnType<typeof vi.fn>,
    fetchPlan: deps.fetchPlan as ReturnType<typeof vi.fn>,
    fetchGym: deps.fetchGym as ReturnType<typeof vi.fn>,
    findExistingPayment: deps.findExistingPayment as ReturnType<typeof vi.fn>,
    insertPayment: deps.insertPayment as ReturnType<typeof vi.fn>,
    generatePaymentLink: deps.generatePaymentLink as ReturnType<typeof vi.fn>,
    sendMessage: deps.sendMessage as ReturnType<typeof vi.fn>,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

const INPUT = { gymId: GYM_ID, memberId: MEMBER_ID, planId: PLAN_ID };

// ─── buildPaymentReferenceId ───────────────────────────────────────────────

describe('buildPaymentReferenceId', () => {
  it('produces gym:member:plan:YYYY-MM in IST', () => {
    const d = new Date(Date.UTC(2026, 4, 15, 9, 0, 0));
    expect(buildPaymentReferenceId('g', 'm', 'p', d)).toBe('g:m:p:2026-05');
  });

  it('rolls forward to the next month when UTC midnight crosses into IST', () => {
    // 31 May 2026 19:30 UTC == 01 June 2026 01:00 IST -> month should be 2026-06.
    const d = new Date(Date.UTC(2026, 4, 31, 19, 30, 0));
    expect(buildPaymentReferenceId('g', 'm', 'p', d)).toBe('g:m:p:2026-06');
  });
});

// ─── validation ────────────────────────────────────────────────────────────

describe('sendPaymentLink — input validation', () => {
  it('rejects empty input fields', async () => {
    const { deps, generatePaymentLink } = makeDeps();
    const r = await sendPaymentLink(deps, { gymId: '', memberId: 'm', planId: 'p' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('invalid_input');
    expect(generatePaymentLink).not.toHaveBeenCalled();
  });
});

// ─── happy path ────────────────────────────────────────────────────────────

describe('sendPaymentLink — happy path', () => {
  it('creates a new payment link, inserts a pending row, and sends WhatsApp', async () => {
    const { deps, insertPayment, generatePaymentLink, sendMessage } = makeDeps();

    const r = await sendPaymentLink(deps, INPUT);

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.shortUrl).toBe('https://rzp.io/i/new');
    expect(r.paymentId).toBe('pay-NEW');
    expect(r.reused).toBe(false);
    expect(r.whatsappSent).toBe(true);
    expect(r.whatsappError).toBeNull();

    expect(generatePaymentLink).toHaveBeenCalledTimes(1);
    const [, recipient, request] = generatePaymentLink.mock.calls[0];
    expect(recipient).toEqual({
      name: 'Asha Patel',
      phone: '+919876543210',
      email: 'asha@example.com',
    });
    expect(request.amount).toBe(150000); // 1500 INR * 100 = paise
    expect(request.currency).toBe('INR');
    expect(request.referenceId).toBe(REFERENCE_ID);
    expect(request.notes).toEqual({
      gym_id: GYM_ID,
      member_id: MEMBER_ID,
      plan_id: PLAN_ID,
    });

    expect(insertPayment).toHaveBeenCalledTimes(1);
    const [insertArg] = insertPayment.mock.calls[0] as [PaymentInsert];
    expect(insertArg).toMatchObject({
      gym_id: GYM_ID,
      member_id: MEMBER_ID,
      plan_id: PLAN_ID,
      amount_paise: 150000,
      currency: 'INR',
      status: 'pending',
      method: 'razorpay',
      provider: 'razorpay',
      provider_link_id: 'plink_NEW',
      short_url: 'https://rzp.io/i/new',
      reference_id: REFERENCE_ID,
    });
    expect(insertArg.expires_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [, to, template] = sendMessage.mock.calls[0];
    expect(to).toEqual({ phone: '+919876543210', name: 'Asha Patel' });
    expect(template.name).toBe(PAYMENT_LINK_TEMPLATE_NAME);
    expect(template.parameters).toEqual([
      'Asha Patel',
      '₹1,500',
      'https://rzp.io/i/new',
    ]);
  });

  it('omits email from recipient when member has none', async () => {
    const { deps, generatePaymentLink } = makeDeps({
      fetchMember: vi.fn(async () => member({ email: null })),
    });
    await sendPaymentLink(deps, INPUT);
    const [, recipient] = generatePaymentLink.mock.calls[0];
    expect(recipient).toEqual({
      name: 'Asha Patel',
      phone: '+919876543210',
    });
  });
});

// ─── reuse path (existing pending+unexpired row) ───────────────────────────

describe('sendPaymentLink — reuse path', () => {
  it('returns the existing short_url and skips both Razorpay and WhatsApp', async () => {
    const existing: ExistingPaymentRow = {
      id: 'pay-OLD',
      status: 'pending',
      short_url: 'https://rzp.io/i/old',
      // 1 hour after the fixed clock -> still unexpired.
      expires_at: new Date(Date.UTC(2026, 4, 15, 10, 0, 0)).toISOString(),
    };
    const { deps, generatePaymentLink, insertPayment, sendMessage } = makeDeps({
      findExistingPayment: vi.fn(async () => existing),
    });

    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.shortUrl).toBe('https://rzp.io/i/old');
    expect(r.paymentId).toBe('pay-OLD');
    expect(r.reused).toBe(true);
    expect(r.whatsappSent).toBe(false);
    expect(r.whatsappError).toBeNull();

    expect(generatePaymentLink).not.toHaveBeenCalled();
    expect(insertPayment).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('does NOT reuse a paid row even if found by reference_id', async () => {
    const paid: ExistingPaymentRow = {
      id: 'pay-OLD',
      status: 'paid',
      short_url: 'https://rzp.io/i/old',
      expires_at: new Date(Date.UTC(2026, 4, 15, 10, 0, 0)).toISOString(),
    };
    const { deps, generatePaymentLink, insertPayment } = makeDeps({
      findExistingPayment: vi.fn(async () => paid),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(true);
    expect(generatePaymentLink).toHaveBeenCalledTimes(1);
    expect(insertPayment).toHaveBeenCalledTimes(1);
  });

  it('does NOT reuse an expired pending row', async () => {
    const expired: ExistingPaymentRow = {
      id: 'pay-OLD',
      status: 'pending',
      short_url: 'https://rzp.io/i/old',
      // 1 hour BEFORE the fixed clock -> expired.
      expires_at: new Date(Date.UTC(2026, 4, 15, 8, 0, 0)).toISOString(),
    };
    const { deps, generatePaymentLink } = makeDeps({
      findExistingPayment: vi.fn(async () => expired),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(true);
    expect(generatePaymentLink).toHaveBeenCalledTimes(1);
  });
});

// ─── race recovery (unique_violation) ──────────────────────────────────────

describe('sendPaymentLink — race recovery', () => {
  it('on unique_violation, re-fetches the racing row and returns its short_url', async () => {
    // First findExistingPayment call: no row (so we proceed to the create
    // path). Second call (after the insert hits unique_violation): the row
    // that landed first.
    const winner: ExistingPaymentRow = {
      id: 'pay-RACE-WIN',
      status: 'pending',
      short_url: 'https://rzp.io/i/race-win',
      expires_at: new Date(Date.UTC(2026, 4, 15, 10, 0, 0)).toISOString(),
    };
    const findExistingPayment = vi
      .fn<(gymId: string, referenceId: string) => Promise<ExistingPaymentRow | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winner);
    const { deps, sendMessage, generatePaymentLink } = makeDeps({
      findExistingPayment,
      insertPayment: vi.fn(
        async (): Promise<InsertOutcome> => ({ ok: false, reason: 'unique_violation' }),
      ),
    });

    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.shortUrl).toBe('https://rzp.io/i/race-win');
    expect(r.paymentId).toBe('pay-RACE-WIN');
    expect(r.reused).toBe(true);
    expect(r.whatsappSent).toBe(false);
    // Razorpay was called once (before the race was visible), WhatsApp was not.
    expect(generatePaymentLink).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(findExistingPayment).toHaveBeenCalledTimes(2);
  });

  it('surfaces race_recovery_failed if the racing row vanishes', async () => {
    const findExistingPayment = vi
      .fn<(gymId: string, referenceId: string) => Promise<ExistingPaymentRow | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    const { deps } = makeDeps({
      findExistingPayment,
      insertPayment: vi.fn(
        async (): Promise<InsertOutcome> => ({ ok: false, reason: 'unique_violation' }),
      ),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('race_recovery_failed');
  });
});

// ─── Razorpay failure → no DB write + no WhatsApp send ─────────────────────

describe('sendPaymentLink — Razorpay failure', () => {
  it('returns payment_link_failed without writing the DB or sending WhatsApp', async () => {
    const { deps, insertPayment, sendMessage } = makeDeps({
      generatePaymentLink: vi.fn(
        async (): Promise<PaymentsResult<PaymentLink>> => ({
          ok: false,
          error: { code: 'rate_limited', message: 'slow down' },
        }),
      ),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('payment_link_failed');
    expect(r.message).toContain('slow down');
    expect(r.details).toEqual({ code: 'rate_limited', message: 'slow down' });
    expect(insertPayment).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

// ─── WhatsApp failure → DB write succeeds + error surfaced ─────────────────

describe('sendPaymentLink — WhatsApp failure', () => {
  it('keeps the DB row and surfaces the WhatsApp error', async () => {
    const { deps, insertPayment } = makeDeps({
      sendMessage: vi.fn(
        async (): Promise<MessagingResult<SentMessage>> => ({
          ok: false,
          error: { code: 'rate_limited', message: 'aisensy throttled' },
        }),
      ),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.paymentId).toBe('pay-NEW');
    expect(r.shortUrl).toBe('https://rzp.io/i/new');
    expect(r.whatsappSent).toBe(false);
    expect(r.whatsappError).toEqual({
      code: 'rate_limited',
      message: 'aisensy throttled',
    });
    expect(insertPayment).toHaveBeenCalledTimes(1);
  });
});

// ─── tenant safety ─────────────────────────────────────────────────────────

describe('sendPaymentLink — tenant safety', () => {
  it('rejects when fetched member belongs to a different gym', async () => {
    const { deps } = makeDeps({
      fetchMember: vi.fn(async () => member({ gym_id: 'gym-B' })),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('plan_member_gym_mismatch');
  });

  it('rejects when fetched plan belongs to a different gym', async () => {
    const { deps } = makeDeps({
      fetchPlan: vi.fn(async () => plan({ gym_id: 'gym-B' })),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('plan_member_gym_mismatch');
  });

  it('returns member_not_found when fetchMember resolves null', async () => {
    const { deps } = makeDeps({ fetchMember: vi.fn(async () => null) });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('member_not_found');
  });

  it('returns plan_not_found when fetchPlan resolves null', async () => {
    const { deps } = makeDeps({ fetchPlan: vi.fn(async () => null) });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('plan_not_found');
  });

  it('returns gym_not_found when fetchGym resolves null', async () => {
    const { deps } = makeDeps({ fetchGym: vi.fn(async () => null) });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('gym_not_found');
  });
});

// ─── currency handling ────────────────────────────────────────────────────

describe('sendPaymentLink — currency handling', () => {
  it('uses the gym currency, not a hardcoded INR', async () => {
    const { deps, generatePaymentLink, sendMessage } = makeDeps({
      fetchGym: vi.fn(async () => gym({ currency: 'USD' })),
      fetchPlan: vi.fn(async () => plan({ price: 25 })),
    });
    const r = await sendPaymentLink(deps, INPUT);
    expect(r.ok).toBe(true);
    const [, , request] = generatePaymentLink.mock.calls[0];
    expect(request.currency).toBe('USD');
    expect(request.amount).toBe(2500);

    const [, , template] = sendMessage.mock.calls[0];
    expect(template.parameters[1]).toBe('USD 25');
  });
});
