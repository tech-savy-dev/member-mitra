import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the singleton supabase client (only `functions.invoke` is exercised
// here). Same hoisted pattern as auth.test.ts.
const supabaseFns = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock('../../src/lib/supabase', () => ({
  supabase: { functions: supabaseFns },
}));

import { sendPaymentLinkRequest } from '../../src/lib/sendPaymentLink';

const goodBody = { memberId: 'm-1', planId: 'p-1' };

beforeEach(() => {
  supabaseFns.invoke.mockReset();
});

describe('sendPaymentLinkRequest', () => {
  it('passes memberId/planId verbatim and forwards a success body', async () => {
    supabaseFns.invoke.mockResolvedValue({
      data: {
        shortUrl: 'https://rzp.io/abc',
        paymentId: 'pay-1',
        reused: false,
        whatsappSent: true,
        whatsappError: null,
      },
      error: null,
    });

    const result = await sendPaymentLinkRequest(goodBody);

    expect(supabaseFns.invoke).toHaveBeenCalledWith('send-payment-link', {
      body: { memberId: 'm-1', planId: 'p-1' },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.shortUrl).toBe('https://rzp.io/abc');
      expect(result.data.paymentId).toBe('pay-1');
      expect(result.data.reused).toBe(false);
      expect(result.data.whatsappSent).toBe(true);
    }
  });

  it('flags an unexpected success shape as `unknown`', async () => {
    supabaseFns.invoke.mockResolvedValue({
      data: { foo: 'bar' },
      error: null,
    });
    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('narrows orchestrator error codes (member_not_found → typed code)', async () => {
    const response = new Response(
      JSON.stringify({ error: 'member_not_found', message: 'Member not found in this gym.' }),
      { status: 404, headers: { 'content-type': 'application/json' } },
    );
    const fnError = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
      context: response,
    });
    supabaseFns.invoke.mockResolvedValue({ data: null, error: fnError });

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('member_not_found');
      expect(result.error.message).toMatch(/member not found/i);
    }
  });

  it('maps 401 to `unauthorized`', async () => {
    const response = new Response(
      JSON.stringify({ error: 'invalid_token' }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    );
    const fnError = Object.assign(new Error('Unauthorized'), { context: response });
    supabaseFns.invoke.mockResolvedValue({ data: null, error: fnError });

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unauthorized');
  });

  it('maps 403 (no_gym_for_user) to `unauthorized`', async () => {
    const response = new Response(
      JSON.stringify({ error: 'no_gym_for_user' }),
      { status: 403, headers: { 'content-type': 'application/json' } },
    );
    const fnError = Object.assign(new Error('Forbidden'), { context: response });
    supabaseFns.invoke.mockResolvedValue({ data: null, error: fnError });

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unauthorized');
  });

  it('falls back to `unknown` for an unrecognized orchestrator code', async () => {
    const response = new Response(
      JSON.stringify({ error: 'random_string', message: 'something blew up' }),
      { status: 500, headers: { 'content-type': 'application/json' } },
    );
    const fnError = Object.assign(new Error('500'), { context: response });
    supabaseFns.invoke.mockResolvedValue({ data: null, error: fnError });

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('unknown');
      expect(result.error.message).toMatch(/something blew up/i);
    }
  });

  it('treats a FunctionsError without a response context as `network`', async () => {
    const fnError = new Error('Failed to fetch');
    supabaseFns.invoke.mockResolvedValue({ data: null, error: fnError });

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('network');
      expect(result.error.message).toMatch(/failed to fetch/i);
    }
  });

  it('catches thrown errors as `network`', async () => {
    supabaseFns.invoke.mockRejectedValue(new Error('connection refused'));

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('network');
      expect(result.error.message).toMatch(/connection refused/i);
    }
  });

  it('uses a fallback message when the response body has none', async () => {
    const response = new Response('', {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
    const fnError = Object.assign(new Error('boom'), { context: response });
    supabaseFns.invoke.mockResolvedValue({ data: null, error: fnError });

    const result = await sendPaymentLinkRequest(goodBody);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('unknown');
      expect(result.error.message).toMatch(/boom/i);
    }
  });
});
