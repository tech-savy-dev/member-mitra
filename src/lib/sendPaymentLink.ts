// UI-side caller for the `send-payment-link` Edge Function (Step 7.3).
//
// Why a thin wrapper instead of inlining `supabase.functions.invoke` in the
// dialog: the dialog stays focused on user-facing state (idle → sending →
// success/error). This lib owns:
//   - typed request body shape
//   - typed result narrowing into the orchestrator's `SendPaymentLinkOk`
//     shape (re-exported via `import type` from `src/lib/payments.ts`) plus a
//     local error shape with a small set of canonical codes
//   - mapping HTTP / FunctionsError surfaces into that codes set so the
//     dialog only ever needs to switch on `code`
//
// IMPORTANT: per CLAUDE.md §7, the Razorpay key secret MUST NOT ship to the
// browser. This file deliberately calls the Edge Function (which holds the
// secret in Deno env) and never imports from `src/lib/payments/razorpay.ts`.

import { supabase } from './supabase';
import type {
  SendPaymentLinkOk as OrchestratorOk,
} from './payments';

export type SendPaymentLinkRequest = {
  memberId: string;
  planId: string;
};

// Edge Function success body — same shape as the orchestrator's OK result
// minus the `ok: true` discriminator (the function unwraps before responding).
export type SendPaymentLinkSuccess = Omit<OrchestratorOk, 'ok'>;

// Canonical UI-side error codes. The Edge Function surfaces orchestrator error
// codes verbatim (`invalid_input`, `member_not_found`, etc.); we add a couple
// of network/transport buckets the dialog needs to render distinct messages for.
export type SendPaymentLinkErrorCode =
  | 'invalid_input'
  | 'member_not_found'
  | 'plan_not_found'
  | 'gym_not_found'
  | 'plan_member_gym_mismatch'
  | 'payment_link_failed'
  | 'race_recovery_failed'
  | 'unauthorized'
  | 'network'
  | 'unknown';

export type SendPaymentLinkError = {
  code: SendPaymentLinkErrorCode;
  message: string;
};

export type SendPaymentLinkUiResult =
  | { ok: true; data: SendPaymentLinkSuccess }
  | { ok: false; error: SendPaymentLinkError };

const FUNCTION_NAME = 'send-payment-link';

// Codes the Edge Function surfaces verbatim. Anything else bucketed to 'unknown'.
const KNOWN_CODES: ReadonlyArray<SendPaymentLinkErrorCode> = [
  'invalid_input',
  'member_not_found',
  'plan_not_found',
  'gym_not_found',
  'plan_member_gym_mismatch',
  'payment_link_failed',
  'race_recovery_failed',
];

function narrowCode(raw: unknown): SendPaymentLinkErrorCode {
  if (typeof raw !== 'string') return 'unknown';
  return (KNOWN_CODES as ReadonlyArray<string>).includes(raw)
    ? (raw as SendPaymentLinkErrorCode)
    : 'unknown';
}

export async function sendPaymentLinkRequest(
  input: SendPaymentLinkRequest,
): Promise<SendPaymentLinkUiResult> {
  try {
    const { data, error } = await supabase.functions.invoke<unknown>(FUNCTION_NAME, {
      body: { memberId: input.memberId, planId: input.planId },
    });

    if (error) {
      // supabase-js wraps non-2xx into FunctionsHttpError. Try to recover the
      // structured body the Edge Function returned (`{ error, message }`) by
      // peeking at the response that's attached to the error.
      const ctx = (error as { context?: unknown }).context;
      const response = ctx instanceof Response ? ctx : null;
      if (response) {
        if (response.status === 401 || response.status === 403) {
          const body = await safeJson(response);
          return {
            ok: false,
            error: {
              code: 'unauthorized',
              message: messageOrDefault(body, 'You are not authorized to send payment links.'),
            },
          };
        }
        const body = await safeJson(response);
        return {
          ok: false,
          error: {
            code: narrowCode(body?.error),
            message: messageOrDefault(body, error.message || 'Could not send payment link.'),
          },
        };
      }
      // No response attached → genuinely a transport error (no network, CORS,
      // function not deployed, etc).
      return {
        ok: false,
        error: { code: 'network', message: error.message || 'Network request failed.' },
      };
    }

    if (!isSuccessBody(data)) {
      return {
        ok: false,
        error: { code: 'unknown', message: 'Edge function returned an unexpected response.' },
      };
    }
    return { ok: true, data };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'network',
        message: e instanceof Error ? e.message : 'Network request failed.',
      },
    };
  }
}

function isSuccessBody(data: unknown): data is SendPaymentLinkSuccess {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.shortUrl === 'string' &&
    typeof d.paymentId === 'string' &&
    typeof d.reused === 'boolean' &&
    typeof d.whatsappSent === 'boolean'
  );
}

async function safeJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await response.text();
    if (!text) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function messageOrDefault(body: Record<string, unknown> | null, fallback: string): string {
  if (body && typeof body.message === 'string' && body.message.trim()) return body.message;
  return fallback;
}
