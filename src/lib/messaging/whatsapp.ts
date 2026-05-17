// AiSensy WhatsApp Business API adapter.
//
// Why AiSensy for V1 (vs Interakt): INR-denominated pricing tiers, no minimum
// commitment on the starter plan, and the campaign-based template model fits
// our once-per-day reminder use case cleanly. Switching to Interakt later
// means writing an `interakt.ts` sibling and routing through `index.ts` -- the
// callers (cron, future "send manual reminder" UI) only see `sendMessage`.
//
// This module is intentionally env-free: callers (Step 6.2 edge function,
// Step 6.4 e2e harness, unit tests) pass an explicit config object and an
// optional fetchImpl. Same module runs unchanged in Vite (browser tests) and
// in the Supabase Edge Function's Deno runtime; only the env reader differs.
//
// Retry is the cron's job (HANDOVER 6.1 + decision in §128). This adapter
// makes exactly one HTTP call and surfaces a typed error per outcome.

const AISENSY_DEFAULT_URL = 'https://backend.aisensy.com/campaign/t1/api/v2';

const E164_RE = /^\+[1-9]\d{6,14}$/;

export type WhatsAppConfig = {
  apiKey: string;
  baseUrl?: string;
};

export type WhatsAppRecipient = {
  phone: string;
  name: string;
};

export type WhatsAppTemplate = {
  campaignName: string;
  parameters: string[];
};

export type MessagingErrorCode =
  | 'invalid_config'
  | 'invalid_recipient'
  | 'invalid_template'
  | 'rate_limited'
  | 'auth_failed'
  | 'provider_error'
  | 'network'
  | 'unknown';

export type MessagingError = { code: MessagingErrorCode; message: string };

export type MessagingResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: MessagingError };

export type SentMessage = {
  providerMessageId?: string;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function err(code: MessagingErrorCode, message: string): MessagingError {
  return { code, message };
}

export async function sendWhatsAppMessage(
  config: WhatsAppConfig,
  to: WhatsAppRecipient,
  template: WhatsAppTemplate,
  fetchImpl: FetchLike = fetch,
): Promise<MessagingResult<SentMessage>> {
  if (!config.apiKey?.trim()) {
    return { ok: false, error: err('invalid_config', 'WhatsApp API key is required.') };
  }
  if (!to.phone || !E164_RE.test(to.phone)) {
    return { ok: false, error: err('invalid_recipient', 'Recipient phone must be in E.164 format.') };
  }
  if (!to.name?.trim()) {
    return { ok: false, error: err('invalid_recipient', 'Recipient name is required.') };
  }
  if (!template.campaignName?.trim()) {
    return { ok: false, error: err('invalid_template', 'Template campaign name is required.') };
  }

  const url = config.baseUrl ?? AISENSY_DEFAULT_URL;
  const payload = {
    apiKey: config.apiKey,
    campaignName: template.campaignName,
    destination: to.phone,
    userName: to.name,
    templateParams: template.parameters,
  };

  let resp: Response;
  try {
    resp = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message.toLowerCase() : '';
    if (
      message.includes('failed to fetch') ||
      message.includes('network') ||
      message.includes('fetch')
    ) {
      return { ok: false, error: err('network', 'Could not reach the WhatsApp provider.') };
    }
    return { ok: false, error: err('unknown', 'Unexpected error sending WhatsApp message.') };
  }

  if (resp.status === 401 || resp.status === 403) {
    return { ok: false, error: err('auth_failed', 'WhatsApp provider rejected the API key.') };
  }
  if (resp.status === 429) {
    return { ok: false, error: err('rate_limited', 'WhatsApp provider rate-limited the request.') };
  }
  if (resp.status >= 500) {
    return { ok: false, error: err('provider_error', `WhatsApp provider error (HTTP ${resp.status}).`) };
  }
  if (!resp.ok) {
    return { ok: false, error: err('provider_error', `WhatsApp provider returned HTTP ${resp.status}.`) };
  }

  let body: unknown = null;
  try {
    body = await resp.json();
  } catch {
    body = null;
  }
  const providerMessageId = extractMessageId(body);
  return { ok: true, data: { providerMessageId } };
}

function extractMessageId(body: unknown): string | undefined {
  if (body && typeof body === 'object') {
    const o = body as Record<string, unknown>;
    if (typeof o.messageId === 'string') return o.messageId;
    if (typeof o.message_id === 'string') return o.message_id;
  }
  return undefined;
}
