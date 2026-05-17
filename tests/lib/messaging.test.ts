import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resolveDriver,
  sendMessage,
  type MessagingEnv,
} from '../../src/lib/messaging';
import { sendWhatsAppMessage } from '../../src/lib/messaging/whatsapp';

// Helper: build a fetch mock that returns a single canned Response. We don't
// stub global fetch -- the adapter accepts a fetchImpl param so each test can
// hand in its own spy and assert on the request payload as well as the result.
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

const validConfig = { apiKey: 'test-api-key' };
const validRecipient = { phone: '+919876543210', name: 'Asha Patel' };
const validTemplate = {
  campaignName: 'membership_expiry_reminder',
  parameters: ['Asha', '12/05/2026'],
};

beforeEach(() => {
  vi.restoreAllMocks();
});

// ─── sendWhatsAppMessage — validation ──────────────────────────────────────

describe('sendWhatsAppMessage validation', () => {
  it('rejects empty apiKey', async () => {
    const fx = fetchOk(200, {});
    const r = await sendWhatsAppMessage({ apiKey: '' }, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only apiKey', async () => {
    const fx = fetchOk(200, {});
    const r = await sendWhatsAppMessage({ apiKey: '   ' }, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects non-E164 phone', async () => {
    const fx = fetchOk(200, {});
    const r = await sendWhatsAppMessage(
      validConfig,
      { phone: '9876543210', name: 'Asha' },
      validTemplate,
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_recipient');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects empty recipient name', async () => {
    const fx = fetchOk(200, {});
    const r = await sendWhatsAppMessage(
      validConfig,
      { phone: '+919876543210', name: '   ' },
      validTemplate,
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_recipient');
    expect(fx).not.toHaveBeenCalled();
  });

  it('rejects empty template campaign name', async () => {
    const fx = fetchOk(200, {});
    const r = await sendWhatsAppMessage(
      validConfig,
      validRecipient,
      { campaignName: '', parameters: [] },
      fx,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_template');
    expect(fx).not.toHaveBeenCalled();
  });
});

// ─── sendWhatsAppMessage — HTTP outcomes ───────────────────────────────────

describe('sendWhatsAppMessage HTTP outcomes', () => {
  it('returns ok with providerMessageId on 200 + messageId in body', async () => {
    const fx = fetchOk(200, { messageId: 'msg_abc123', status: 'sent' });
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.providerMessageId).toBe('msg_abc123');
    expect(fx).toHaveBeenCalledTimes(1);
  });

  it('returns ok with undefined providerMessageId when body lacks one', async () => {
    const fx = fetchOk(200, { status: 'queued' });
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.providerMessageId).toBeUndefined();
  });

  it('falls back to snake_case message_id key', async () => {
    const fx = fetchOk(200, { message_id: 'mid-snake' });
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.providerMessageId).toBe('mid-snake');
  });

  it('returns ok even if response body is not JSON', async () => {
    const fx = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('Unexpected end of JSON input');
      },
    })) as unknown as typeof fetch;
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.providerMessageId).toBeUndefined();
  });

  it('maps 401 to auth_failed', async () => {
    const fx = fetchOk(401, { error: 'invalid key' });
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('auth_failed');
  });

  it('maps 403 to auth_failed', async () => {
    const fx = fetchOk(403, {});
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('auth_failed');
  });

  it('maps 429 to rate_limited', async () => {
    const fx = fetchOk(429, {});
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('rate_limited');
  });

  it('maps generic 4xx (e.g. 400) to provider_error', async () => {
    const fx = fetchOk(400, { error: 'bad params' });
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('maps 500 to provider_error', async () => {
    const fx = fetchOk(500, {});
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('maps 503 to provider_error', async () => {
    const fx = fetchOk(503, {});
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('provider_error');
  });

  it('maps fetch network error to network', async () => {
    const fx = fetchThrows(new Error('Failed to fetch'));
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('maps unknown thrown errors to unknown', async () => {
    const fx = fetchThrows(new Error('something exploded'));
    const r = await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unknown');
  });
});

// ─── sendWhatsAppMessage — request shape ───────────────────────────────────

describe('sendWhatsAppMessage request payload', () => {
  it('POSTs JSON body with the AiSensy v2 field names', async () => {
    const fx = fetchOk(200, { messageId: 'm1' });
    await sendWhatsAppMessage(validConfig, validRecipient, validTemplate, fx);
    expect(fx).toHaveBeenCalledTimes(1);
    const [url, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('https://backend.aisensy.com/campaign/t1/api/v2');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)?.['Content-Type']).toBe('application/json');
    const body = JSON.parse(init?.body as string);
    expect(body).toEqual({
      apiKey: 'test-api-key',
      campaignName: 'membership_expiry_reminder',
      destination: '+919876543210',
      userName: 'Asha Patel',
      templateParams: ['Asha', '12/05/2026'],
    });
  });

  it('uses config.baseUrl override when provided', async () => {
    const fx = fetchOk(200, {});
    await sendWhatsAppMessage(
      { apiKey: 'k', baseUrl: 'https://staging.aisensy.test/v2' },
      validRecipient,
      validTemplate,
      fx,
    );
    const [url] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('https://staging.aisensy.test/v2');
  });
});

// ─── resolveDriver ─────────────────────────────────────────────────────────

describe('resolveDriver', () => {
  it('defaults to aisensy when driver is unset', () => {
    expect(resolveDriver({})).toBe('aisensy');
  });

  it('returns stub when driver=stub', () => {
    expect(resolveDriver({ driver: 'stub' })).toBe('stub');
  });

  it('returns aisensy for any other value', () => {
    expect(resolveDriver({ driver: 'interakt' })).toBe('aisensy');
    expect(resolveDriver({ driver: 'aisensy' })).toBe('aisensy');
    expect(resolveDriver({ driver: '' })).toBe('aisensy');
  });
});

// ─── sendMessage (generic entry point) ─────────────────────────────────────

describe('sendMessage', () => {
  const recipient = { phone: '+919876543210', name: 'Asha Patel' };
  const template = { name: 'membership_expiry_reminder', parameters: ['Asha', '12/05/2026'] };

  it('stub driver returns ok without calling fetch', async () => {
    const fx = vi.fn() as unknown as typeof fetch;
    const env: MessagingEnv = { driver: 'stub' };
    const r = await sendMessage(env, recipient, template, fx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.providerMessageId).toMatch(/^stub-membership_expiry_reminder-\+91/);
    }
    expect(fx).not.toHaveBeenCalled();
  });

  it('aisensy driver routes through whatsapp adapter with mapped fields', async () => {
    const fx = fetchOk(200, { messageId: 'wamid.x1' });
    const env: MessagingEnv = { aisensyApiKey: 'live-key' };
    const r = await sendMessage(env, recipient, template, fx);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.providerMessageId).toBe('wamid.x1');
    const [, init] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    const body = JSON.parse(init?.body as string);
    expect(body.apiKey).toBe('live-key');
    expect(body.campaignName).toBe('membership_expiry_reminder');
  });

  it('aisensy driver surfaces invalid_config when api key missing', async () => {
    const fx = fetchOk(200, {});
    const env: MessagingEnv = {};
    const r = await sendMessage(env, recipient, template, fx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_config');
    expect(fx).not.toHaveBeenCalled();
  });

  it('aisensy driver passes baseUrl override through', async () => {
    const fx = fetchOk(200, {});
    const env: MessagingEnv = {
      aisensyApiKey: 'k',
      aisensyBaseUrl: 'https://staging.aisensy.test/v2',
    };
    await sendMessage(env, recipient, template, fx);
    const [url] = (fx as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('https://staging.aisensy.test/v2');
  });
});
