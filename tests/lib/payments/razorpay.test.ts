import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createRazorpayPaymentLink,
  type RazorpayConfig,
  type RazorpayPaymentLinkInput,
} from '../../../src/lib/payments/razorpay';

// Helper: build a fetch mock that returns a single canned Response. Mirrors the
// messaging test pattern -- adapter accepts a fetchImpl so each test hands in
// its own spy and asserts on request payload + result without touching global
// fetch.
function fetchOk(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

function fetchThrows(error: Error): typeof fetch {
  return vi.fn(async () => {
    throw error;
  }) as unknown as typeof fetch;
}

const validConfig: RazorpayConfig = {
  keyId: 'rzp_test_keyid',
  keySecret: 'rzp_test_secret',
};

const validInput: RazorpayPaymentLinkInput = {
  amountPaise: 150000,
  currency: 'INR',
  customer: {
    name: 'Asha Patel',
    contact: '+919876543210',
    email: 'asha@example.com',
  },
  referenceId: 'gym-a:mem-1:plan-monthly:2026-05',
  description: 'Monthly membership renewal',
};

const validResponse = {
  id: 'plink_TEST123',
  short_url: 'https://rzp.io/i/abc123',
  status: 'created',
  amount: 150000,
  currency: 'INR',
  expire_by: 1717200000,
};

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─── validation ────────────────────────────────────────────────────────────

describe('createRazorpayPaymentLink validation', () => {
  it('rejects empty keyId', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink({ keyId: '', keySecret: 's' }, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only keyId', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink({ keyId: '   ', keySecret: 's' }, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects empty keySecret', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink({ keyId: 'k', keySecret: '' }, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects non-positive amount', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, amountPaise: 0 },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects non-integer amount (would be paise rounding bug)', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, amountPaise: 150.5 },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects malformed currency code', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, currency: 'inr' },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects empty customer name', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, customer: { ...validInput.customer, name: '   ' } },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects non-E164 customer contact', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, customer: { ...validInput.customer, contact: '9876543210' } },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects malformed customer email when provided', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, customer: { ...validInput.customer, email: 'not-an-email' } },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });

  it('accepts customer without email (it is optional)', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, customer: { name: 'A', contact: '+919876543210' } },
      fx,
    );
    expect(r.ok).toBe(true);
    expect(fx).toHaveBeenCalledTimes(1);
  });

  it('rejects non-integer expireBy', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(
      validConfig,
      { ...validInput, expireBy: 1.5 },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
    expect(fx).not.toHaveBeenCalled();
  });
});

// ─── HTTP outcomes ─────────────────────────────────────────────────────────

describe('createRazorpayPaymentLink HTTP outcomes', () => {
  it('returns parsed payment link on 200', async () => {
    const fx = fetchOk(200, validResponse);
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.providerLinkId).toBe('plink_TEST123');
      expect(r.data.shortUrl).toBe('https://rzp.io/i/abc123');
      expect(r.data.status).toBe('created');
      expect(r.data.amountPaise).toBe(150000);
      expect(r.data.currency).toBe('INR');
      expect(r.data.expiresAt).toBe(1717200000);
    }
  });

  it('defaults status to "created" if response omits it', async () => {
    const fx = fetchOk(200, { ...validResponse, status: undefined });
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.status).toBe('created');
  });

  it('returns provider_error when id is missing from response', async () => {
    const fx = fetchOk(200, { short_url: 'https://rzp.io/i/x' });
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('returns provider_error when short_url is missing from response', async () => {
    const fx = fetchOk(200, { id: 'plink_x' });
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('returns provider_error when response body is not valid JSON', async () => {
    const fx = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('Unexpected end of JSON input');
      },
    })) as unknown as typeof fetch;
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('maps 401 to auth_failed', async () => {
    const fx = fetchOk(401, { error: { description: 'Invalid key' } });
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('auth_failed');
  });

  it('maps 403 to auth_failed', async () => {
    const fx = fetchOk(403, {});
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('auth_failed');
  });

  it('maps 429 to rate_limited', async () => {
    const fx = fetchOk(429, {});
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('rate_limited');
  });

  it('maps 400 to provider_error and surfaces description from body', async () => {
    const fx = fetchOk(400, {
      error: { description: 'The amount field is required' },
    });
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('provider_error');
      expect(r.error.message).toBe('The amount field is required');
    }
  });

  it('falls back to status-code message on 4xx with unparseable body', async () => {
    const fx = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => {
        throw new Error('not json');
      },
    })) as unknown as typeof fetch;
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('provider_error');
      expect(r.error.message).toContain('HTTP 400');
    }
  });

  it('maps 500 to provider_error', async () => {
    const fx = fetchOk(500, {});
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('maps 503 to provider_error', async () => {
    const fx = fetchOk(503, {});
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('maps fetch network error to network', async () => {
    const fx = fetchThrows(new Error('Failed to fetch'));
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('maps unknown thrown errors to unknown', async () => {
    const fx = fetchThrows(new Error('something exploded'));
    const r = await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unknown');
  });
});

// ─── request shape ─────────────────────────────────────────────────────────

describe('createRazorpayPaymentLink request payload', () => {
  it('POSTs to /v1/payment_links with Basic auth and JSON body', async () => {
    const fx = fetchOk(200, validResponse);
    await createRazorpayPaymentLink(validConfig, validInput, fx);
    expect(fx).toHaveBeenCalledTimes(1);
    const [url, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock
      .calls[0];
    expect(url).toBe('https://api.razorpay.com/v1/payment_links');
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe(
      `Basic ${btoa('rzp_test_keyid:rzp_test_secret')}`,
    );
  });

  it('serialises the documented Razorpay field names', async () => {
    const fx = fetchOk(200, validResponse);
    await createRazorpayPaymentLink(
      validConfig,
      {
        ...validInput,
        expireBy: 1717200000,
        callbackUrl: 'https://app.example.com/return',
        notes: { gym_id: 'g-1', member_id: 'm-1' },
      },
      fx,
    );
    const [, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    const body = JSON.parse(init?.body as string);
    expect(body).toEqual({
      amount: 150000,
      currency: 'INR',
      customer: {
        name: 'Asha Patel',
        contact: '+919876543210',
        email: 'asha@example.com',
      },
      notify: { sms: false, email: false },
      reminder_enable: false,
      reference_id: 'gym-a:mem-1:plan-monthly:2026-05',
      description: 'Monthly membership renewal',
      expire_by: 1717200000,
      callback_url: 'https://app.example.com/return',
      callback_method: 'get',
      notes: { gym_id: 'g-1', member_id: 'm-1' },
    });
  });

  it('omits optional fields cleanly when not provided', async () => {
    const fx = fetchOk(200, validResponse);
    await createRazorpayPaymentLink(
      validConfig,
      {
        amountPaise: 99900,
        currency: 'INR',
        customer: { name: 'A', contact: '+919876543210' },
      },
      fx,
    );
    const [, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    const body = JSON.parse(init?.body as string);
    expect(body).toEqual({
      amount: 99900,
      currency: 'INR',
      customer: { name: 'A', contact: '+919876543210' },
      notify: { sms: false, email: false },
      reminder_enable: false,
    });
    expect(body.reference_id).toBeUndefined();
    expect(body.description).toBeUndefined();
    expect(body.expire_by).toBeUndefined();
    expect(body.callback_url).toBeUndefined();
    expect(body.callback_method).toBeUndefined();
    expect(body.notes).toBeUndefined();
  });

  it('uses config.baseUrl override when provided', async () => {
    const fx = fetchOk(200, validResponse);
    await createRazorpayPaymentLink(
      { ...validConfig, baseUrl: 'https://staging.razorpay.test/v1' },
      validInput,
      fx,
    );
    const [url] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('https://staging.razorpay.test/v1/payment_links');
  });
});
