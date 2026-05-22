import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CASH_RECEIPT_TEMPLATE_NAME,
  recordCashPayment,
  type GymRow,
  type MemberRow,
  type PlanRow,
  type RecordCashPaymentDeps,
  type RecordCashPaymentRpcInput,
} from '../../src/lib/cashPayments';
import type {
  MessagingResult,
  SentMessage,
} from '../../src/lib/messaging';

const GYM_ID = 'gym-A';
const MEMBER_ID = 'mem-1';
const PLAN_ID = 'plan-monthly';

function member(overrides: Partial<MemberRow> = {}): MemberRow {
  return {
    id: MEMBER_ID,
    gym_id: GYM_ID,
    name: 'Asha Patel',
    phone: '+919876543210',
    current_expiry_date: '2026-05-20',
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

function messageOk(): MessagingResult<SentMessage> {
  return { ok: true, data: { providerMessageId: 'wa-cash-1' } };
}

type DepOverrides = Partial<RecordCashPaymentDeps>;

function makeDeps(overrides: DepOverrides = {}): {
  deps: RecordCashPaymentDeps;
  fetchMember: ReturnType<typeof vi.fn>;
  fetchPlan: ReturnType<typeof vi.fn>;
  fetchGym: ReturnType<typeof vi.fn>;
  recordRpc: ReturnType<typeof vi.fn>;
  sendMessage: ReturnType<typeof vi.fn>;
} {
  // 2026-05-15 09:00:00 UTC -> 14:30:00 IST -> YYYY-MM-DD = 2026-05-15.
  const fixedNow = () => new Date(Date.UTC(2026, 4, 15, 9, 0, 0));

  const deps: RecordCashPaymentDeps = {
    messagingEnv: { driver: 'stub' },
    now: fixedNow,
    fetchMember: vi.fn(async () => member()),
    fetchPlan: vi.fn(async () => plan()),
    fetchGym: vi.fn(async () => gym()),
    recordCashPayment: vi.fn(async (_input: RecordCashPaymentRpcInput) => ({
      paymentId: 'pay-cash-1',
    })),
    sendMessage: vi.fn(async () => messageOk()),
    ...overrides,
  };
  return {
    deps,
    fetchMember: deps.fetchMember as ReturnType<typeof vi.fn>,
    fetchPlan: deps.fetchPlan as ReturnType<typeof vi.fn>,
    fetchGym: deps.fetchGym as ReturnType<typeof vi.fn>,
    recordRpc: deps.recordCashPayment as ReturnType<typeof vi.fn>,
    sendMessage: deps.sendMessage as ReturnType<typeof vi.fn>,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('recordCashPayment — input validation', () => {
  it('rejects empty gymId', async () => {
    const { deps } = makeDeps();
    const result = await recordCashPayment(deps, {
      gymId: '',
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result).toEqual({
      ok: false,
      code: 'invalid_input',
      message: expect.stringContaining('required'),
    });
  });

  it('rejects whitespace-only memberId', async () => {
    const { deps } = makeDeps();
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: '   ',
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('invalid_input');
  });

  it('rejects empty planId', async () => {
    const { deps, recordRpc } = makeDeps();
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: '',
    });
    expect(result.ok).toBe(false);
    expect(recordRpc).not.toHaveBeenCalled();
  });
});

describe('recordCashPayment — resolution failures', () => {
  it('returns member_not_found when fetchMember returns null', async () => {
    const { deps, recordRpc } = makeDeps({
      fetchMember: vi.fn(async () => null),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('member_not_found');
    expect(recordRpc).not.toHaveBeenCalled();
  });

  it('returns plan_not_found when fetchPlan returns null', async () => {
    const { deps } = makeDeps({
      fetchPlan: vi.fn(async () => null),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('plan_not_found');
  });

  it('returns gym_not_found when fetchGym returns null', async () => {
    const { deps } = makeDeps({
      fetchGym: vi.fn(async () => null),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('gym_not_found');
  });

  it('returns plan_member_gym_mismatch when member.gym_id differs from input.gymId', async () => {
    const { deps, recordRpc } = makeDeps({
      fetchMember: vi.fn(async () => member({ gym_id: 'gym-OTHER' })),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('plan_member_gym_mismatch');
    expect(recordRpc).not.toHaveBeenCalled();
  });

  it('returns plan_member_gym_mismatch when plan.gym_id differs from input.gymId', async () => {
    const { deps } = makeDeps({
      fetchPlan: vi.fn(async () => plan({ gym_id: 'gym-OTHER' })),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('plan_member_gym_mismatch');
  });
});

describe('recordCashPayment — happy path & expiry math', () => {
  it('current_expiry_date > today: extends from current_expiry_date', async () => {
    // today (IST 2026-05-15 14:30) -> 2026-05-15
    // current_expiry_date 2026-05-20 -> later
    // 2026-05-20 + 30 days = 2026-06-19
    const { deps, recordRpc, sendMessage } = makeDeps();
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.paymentId).toBe('pay-cash-1');
    expect(result.paidOn).toBe('2026-05-15');
    expect(result.newExpiry).toBe('2026-06-19');
    expect(result.amountPaise).toBe(150000);
    expect(result.currency).toBe('INR');
    expect(result.whatsappSent).toBe(true);
    expect(result.whatsappError).toBeNull();

    expect(recordRpc).toHaveBeenCalledTimes(1);
    expect(recordRpc).toHaveBeenCalledWith({
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
      amountPaise: 150000,
      currency: 'INR',
      paidOn: '2026-05-15',
      newExpiry: '2026-06-19',
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('current_expiry_date < today: extends from today', async () => {
    // current_expiry_date 2026-05-10 (expired) -> base = today 2026-05-15
    // 2026-05-15 + 30 = 2026-06-14
    const { deps } = makeDeps({
      fetchMember: vi.fn(async () => member({ current_expiry_date: '2026-05-10' })),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.newExpiry).toBe('2026-06-14');
  });

  it('current_expiry_date is null: extends from today', async () => {
    const { deps } = makeDeps({
      fetchMember: vi.fn(async () => member({ current_expiry_date: null })),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.newExpiry).toBe('2026-06-14');
  });
});

describe('recordCashPayment — RPC errors & WhatsApp non-fatal', () => {
  it('record_failed when recordCashPayment dep throws', async () => {
    const { deps, sendMessage } = makeDeps({
      recordCashPayment: vi.fn(async () => {
        throw new Error('insufficient_privilege on record_cash_payment_paid');
      }),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('record_failed');
      expect(result.message).toContain('insufficient_privilege');
    }
    // WhatsApp must NOT fire if the DB write failed -- nothing to confirm.
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('record_failed with generic message when dep throws non-Error', async () => {
    const { deps } = makeDeps({
      recordCashPayment: vi.fn(async () => {
        throw 'string thrown'; // eslint-disable-line @typescript-eslint/no-throw-literal
      }),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('record_failed');
      expect(result.message).toMatch(/failed to record cash payment/i);
    }
  });

  it('WhatsApp failure does NOT roll back: ok=true, whatsappSent=false, error surfaced', async () => {
    const { deps, recordRpc } = makeDeps({
      sendMessage: vi.fn(
        async (): Promise<MessagingResult<SentMessage>> => ({
          ok: false,
          error: { code: 'provider_error', message: 'AiSensy 500' },
        }),
      ),
    });
    const result = await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.paymentId).toBe('pay-cash-1');
    expect(result.whatsappSent).toBe(false);
    expect(result.whatsappError).toEqual({ code: 'provider_error', message: 'AiSensy 500' });
    // RPC still ran exactly once.
    expect(recordRpc).toHaveBeenCalledTimes(1);
  });

  it('uses CASH_RECEIPT_TEMPLATE_NAME and a single formatted-amount parameter', async () => {
    const { deps, sendMessage } = makeDeps();
    await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [, recipient, template] = sendMessage.mock.calls[0];
    expect(recipient).toEqual({ phone: '+919876543210', name: 'Asha Patel' });
    expect(template).toEqual({
      name: CASH_RECEIPT_TEMPLATE_NAME,
      parameters: ['₹1,500'],
    });
  });
});

describe('recordCashPayment — amount + currency formatting', () => {
  it('converts plan.price (whole units) to paise at the RPC boundary', async () => {
    const { deps, recordRpc } = makeDeps({
      fetchPlan: vi.fn(async () => plan({ price: 1234 })),
    });
    await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    expect(recordRpc.mock.calls[0][0].amountPaise).toBe(123400);
  });

  it('non-INR currency: template uses ISO code prefix instead of ₹', async () => {
    const { deps, sendMessage } = makeDeps({
      fetchGym: vi.fn(async () => gym({ currency: 'USD' })),
      fetchPlan: vi.fn(async () => plan({ price: 25 })),
    });
    await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    const [, , template] = sendMessage.mock.calls[0];
    expect(template.parameters[0]).toMatch(/USD\s*25/);
  });

  it('INR formatting uses Indian grouping (lakh / crore)', async () => {
    const { deps, sendMessage } = makeDeps({
      fetchPlan: vi.fn(async () => plan({ price: 125000 })),
    });
    await recordCashPayment(deps, {
      gymId: GYM_ID,
      memberId: MEMBER_ID,
      planId: PLAN_ID,
    });
    const [, , template] = sendMessage.mock.calls[0];
    // 125000 -> Indian grouping renders as 1,25,000
    expect(template.parameters[0]).toBe('₹1,25,000');
  });
});
