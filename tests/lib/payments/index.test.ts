import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  generatePaymentLink,
  resolveDriver,
  type PaymentsEnv,
} from '../../../src/lib/payments/index';

function fetchOk(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

const recipient = {
  name: 'Asha Patel',
  phone: '+919876543210',
  email: 'asha@example.com',
};

const request = {
  amount: 150000,
  currency: 'INR',
  referenceId: 'gym-a:mem-1:plan-monthly:2026-05',
  description: 'Monthly membership renewal',
};

const razorpayResponse = {
  id: 'plink_ABC',
  short_url: 'https://rzp.io/i/abc',
  status: 'created',
  amount: 150000,
  currency: 'INR',
};

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─── resolveDriver ─────────────────────────────────────────────────────────

describe('resolveDriver', () => {
  it('defaults to razorpay when driver is unset', () => {
    expect(resolveDriver({})).toBe('razorpay');
  });

  it('returns stub when driver=stub', () => {
    expect(resolveDriver({ driver: 'stub' })).toBe('stub');
  });

  it('returns razorpay for any other value', () => {
    expect(resolveDriver({ driver: 'stripe' })).toBe('razorpay');
    expect(resolveDriver({ driver: 'razorpay' })).toBe('razorpay');
    expect(resolveDriver({ driver: '' })).toBe('razorpay');
  });
});

// ─── generatePaymentLink ───────────────────────────────────────────────────

describe('generatePaymentLink', () => {
  it('stub driver returns ok without calling fetch', async () => {
    const fx = vi.fn() as unknown as typeof fetch;
    const env: PaymentsEnv = { driver: 'stub' };
    const r = await generatePaymentLink(env, recipient, request, fx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.providerLinkId).toMatch(/^stub-/);
      expect(r.data.shortUrl).toMatch(/^https:\/\/stub\.local\/pl\//);
      expect(r.data.amountPaise).toBe(150000);
      expect(r.data.currency).toBe('INR');
      expect(r.data.status).toBe('created');
    }
    expect(fx).not.toHaveBeenCalled();
  });

  it('stub driver derives id from referenceId when present, phone otherwise', async () => {
    const env: PaymentsEnv = { driver: 'stub' };
    const withRef = await generatePaymentLink(env, recipient, request);
    if (withRef.ok) {
      expect(withRef.data.providerLinkId).toBe(
        'stub-gym-a:mem-1:plan-monthly:2026-05',
      );
    }
    const withoutRef = await generatePaymentLink(env, recipient, {
      amount: 1000,
      currency: 'INR',
    });
    if (withoutRef.ok) {
      expect(withoutRef.data.providerLinkId).toBe('stub-+919876543210');
    }
  });

  it('razorpay driver routes through createRazorpayPaymentLink with mapped fields', async () => {
    const fx = fetchOk(200, razorpayResponse);
    const env: PaymentsEnv = {
      razorpayKeyId: 'rzp_live_id',
      razorpayKeySecret: 'rzp_live_secret',
    };
    const r = await generatePaymentLink(env, recipient, request, fx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.providerLinkId).toBe('plink_ABC');
      expect(r.data.shortUrl).toBe('https://rzp.io/i/abc');
    }
    expect(fx).toHaveBeenCalledTimes(1);
    const [url, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock
      .calls[0];
    expect(url).toBe('https://api.razorpay.com/v1/payment_links');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${btoa('rzp_live_id:rzp_live_secret')}`);
    const body = JSON.parse(init?.body as string);
    expect(body.amount).toBe(150000);
    expect(body.currency).toBe('INR');
    expect(body.customer).toEqual({
      name: 'Asha Patel',
      contact: '+919876543210',
      email: 'asha@example.com',
    });
    expect(body.reference_id).toBe('gym-a:mem-1:plan-monthly:2026-05');
    expect(body.description).toBe('Monthly membership renewal');
  });

  it('razorpay driver surfaces invalid_config when credentials missing', async () => {
    const fx = fetchOk(200, razorpayResponse);
    const env: PaymentsEnv = {};
    const r = await generatePaymentLink(env, recipient, request, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('razorpay driver passes baseUrl override through', async () => {
    const fx = fetchOk(200, razorpayResponse);
    const env: PaymentsEnv = {
      razorpayKeyId: 'k',
      razorpayKeySecret: 's',
      razorpayBaseUrl: 'https://staging.razorpay.test/v1',
    };
    await generatePaymentLink(env, recipient, request, fx);
    const [url] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('https://staging.razorpay.test/v1/payment_links');
  });

  it('razorpay driver forwards optional fields (expireBy, callbackUrl, notes)', async () => {
    const fx = fetchOk(200, razorpayResponse);
    const env: PaymentsEnv = {
      razorpayKeyId: 'k',
      razorpayKeySecret: 's',
    };
    await generatePaymentLink(
      env,
      recipient,
      {
        ...request,
        expireBy: 1717200000,
        callbackUrl: 'https://app.example.com/return',
        notes: { gym_id: 'g-1' },
      },
      fx,
    );
    const [, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    const body = JSON.parse(init?.body as string);
    expect(body.expire_by).toBe(1717200000);
    expect(body.callback_url).toBe('https://app.example.com/return');
    expect(body.callback_method).toBe('get');
    expect(body.notes).toEqual({ gym_id: 'g-1' });
  });

  it('razorpay driver omits email from customer when recipient has none', async () => {
    const fx = fetchOk(200, razorpayResponse);
    const env: PaymentsEnv = {
      razorpayKeyId: 'k',
      razorpayKeySecret: 's',
    };
    await generatePaymentLink(
      env,
      { name: 'A', phone: '+919876543210' },
      { amount: 100, currency: 'INR' },
      fx,
    );
    const [, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    const body = JSON.parse(init?.body as string);
    expect(body.customer).toEqual({ name: 'A', contact: '+919876543210' });
    expect(body.customer.email).toBeUndefined();
  });
});
