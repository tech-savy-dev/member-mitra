// UI-side caller for the `record-cash-payment` Edge Function (Step 9.1).
//
// Why a thin wrapper instead of inlining `supabase.functions.invoke` in the
// dialog: the dialog stays focused on user-facing state (idle → sending →
// success/error). This lib owns:
//   - typed request body shape
//   - typed result narrowing into the orchestrator's `RecordCashPaymentOk`
//     shape (re-exported via `import type` from `src/lib/cashPayments.ts`)
//     plus a local error shape with a small set of canonical codes
//   - mapping HTTP / FunctionsError surfaces into that codes set so the
//     dialog only ever needs to switch on `code`
//
// IMPORTANT: per CLAUDE.md §7, the AiSensy API key MUST NOT ship to the
// browser. This file deliberately calls the Edge Function (which holds the
// key in Deno env) and never imports from `src/lib/messaging/whatsapp.ts`.
//
// Mirror of `src/lib/sendPaymentLink.ts` -- same pattern (#72: FunctionsError
// context narrowing) so the dialog's state machine is identical between the
// Razorpay and cash flows.

import { supabase } from './supabase';
import type {
  RecordCashPaymentOk as OrchestratorOk,
} from './cashPayments';

export type RecordCashPaymentRequest = {
  memberId: string;
  planId: string;
};

// Edge Function success body — same shape as the orchestrator's OK result
// minus the `ok: true` discriminator (the function unwraps before responding).
export type RecordCashPaymentSuccess = Omit<OrchestratorOk, 'ok'>;

// Canonical UI-side error codes. The Edge Function surfaces orchestrator error
// codes verbatim; we add network/auth buckets the dialog renders distinct
// messages for.
export type RecordCashPaymentErrorCode =
  | 'invalid_input'
  | 'member_not_found'
  | 'plan_not_found'
  | 'gym_not_found'
  | 'plan_member_gym_mismatch'
  | 'record_failed'
  | 'unauthorized'
  | 'network'
  | 'unknown';

export type RecordCashPaymentError = {
  code: RecordCashPaymentErrorCode;
  message: string;
};

export type RecordCashPaymentUiResult =
  | { ok: true; data: RecordCashPaymentSuccess }
  | { ok: false; error: RecordCashPaymentError };

const FUNCTION_NAME = 'record-cash-payment';

const KNOWN_CODES: ReadonlyArray<RecordCashPaymentErrorCode> = [
  'invalid_input',
  'member_not_found',
  'plan_not_found',
  'gym_not_found',
  'plan_member_gym_mismatch',
  'record_failed',
];

function narrowCode(raw: unknown): RecordCashPaymentErrorCode {
  if (typeof raw !== 'string') return 'unknown';
  return (KNOWN_CODES as ReadonlyArray<string>).includes(raw)
    ? (raw as RecordCashPaymentErrorCode)
    : 'unknown';
}

export async function recordCashPaymentRequest(
  input: RecordCashPaymentRequest,
): Promise<RecordCashPaymentUiResult> {
  try {
    const { data, error } = await supabase.functions.invoke<unknown>(FUNCTION_NAME, {
      body: { memberId: input.memberId, planId: input.planId },
    });

    if (error) {
      // supabase-js wraps non-2xx into FunctionsHttpError. Try to recover the
      // structured body the Edge Function returned (`{ error, message }`).
      const ctx = (error as { context?: unknown }).context;
      const response = ctx instanceof Response ? ctx : null;
      if (response) {
        if (response.status === 401 || response.status === 403) {
          const body = await safeJson(response);
          return {
            ok: false,
            error: {
              code: 'unauthorized',
              message: messageOrDefault(body, 'You are not authorized to record cash payments.'),
            },
          };
        }
        const body = await safeJson(response);
        return {
          ok: false,
          error: {
            code: narrowCode(body?.error),
            message: messageOrDefault(body, error.message || 'Could not record cash payment.'),
          },
        };
      }
      // No response attached → genuinely a transport error.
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

function isSuccessBody(data: unknown): data is RecordCashPaymentSuccess {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.paymentId === 'string' &&
    typeof d.paidOn === 'string' &&
    typeof d.newExpiry === 'string' &&
    typeof d.amountPaise === 'number' &&
    typeof d.currency === 'string' &&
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
