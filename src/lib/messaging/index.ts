// Generic messaging entry point. Per CLAUDE.md §8 adapter rules the UI / cron
// MUST call `sendMessage()` from this module, NOT a vendor-specific function.
// Swapping providers later means writing another adapter (e.g. `interakt.ts`)
// and extending the driver switch -- callers stay untouched.
//
// Env is passed in explicitly, not read here, so the same module works in
// Vite (browser tests) and Deno (edge functions). Step 6.2's edge function
// will hand in `Deno.env`-derived values; tests pass any object.

import {
  sendWhatsAppMessage,
  type MessagingResult,
  type SentMessage,
  type WhatsAppConfig,
} from './whatsapp.ts';

export type {
  MessagingError,
  MessagingErrorCode,
  MessagingResult,
  SentMessage,
} from './whatsapp.ts';

export type MessagingDriver = 'aisensy' | 'stub';

export type MessagingEnv = {
  driver?: string;
  aisensyApiKey?: string;
  aisensyBaseUrl?: string;
};

export type Recipient = {
  phone: string;
  name: string;
};

export type MessageTemplate = {
  name: string;
  parameters: string[];
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function resolveDriver(env: MessagingEnv): MessagingDriver {
  return env.driver === 'stub' ? 'stub' : 'aisensy';
}

export async function sendMessage(
  env: MessagingEnv,
  to: Recipient,
  template: MessageTemplate,
  fetchImpl?: FetchLike,
): Promise<MessagingResult<SentMessage>> {
  const driver = resolveDriver(env);

  if (driver === 'stub') {
    return {
      ok: true,
      data: { providerMessageId: `stub-${template.name}-${to.phone}` },
    };
  }

  const config: WhatsAppConfig = {
    apiKey: env.aisensyApiKey ?? '',
    baseUrl: env.aisensyBaseUrl,
  };
  return sendWhatsAppMessage(
    config,
    { phone: to.phone, name: to.name },
    { campaignName: template.name, parameters: template.parameters },
    fetchImpl,
  );
}
