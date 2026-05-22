// Supabase Edge Function: razorpay-webhook (Step 8.1)
//
// Receives `payment_link.paid` (and adjacent) events from Razorpay. Verifies
// the HMAC-SHA256 signature against `RAZORPAY_WEBHOOK_SECRET` BEFORE doing
// anything else with the body, then hands the parsed event to the pure
// orchestrator in `src/lib/webhooks/razorpay.ts`.
//
// CRITICAL invariants (CLAUDE.md §7):
//
//   1. The signature is computed over the RAW REQUEST BYTES, not the
//      re-serialised JSON. We `await req.text()` once and then pass that
//      same string into both the HMAC and JSON.parse. Re-stringifying after
//      `req.json()` is the classic mistake that quietly invalidates every
//      signature.
//
//   2. Constant-time hex comparison via byte-wise XOR accumulation. A
//      `===` compare on hex strings leaks length and prefix info to a
//      timing attacker. We compare the lower-cased hex characters one at a
//      time and only branch on the OR'd result at the very end.
//
//   3. We do NOT log unverified request bodies. A bad signature → 401 with
//      a short stderr line ("signature mismatch") and nothing else. We
//      never want an unauthenticated caller to be able to write into our
//      logs at scale.
//
//   4. The service-role key + webhook secret are Deno-side only. Nothing in
//      this file reaches the browser bundle (it's @ts-nocheck and lives
//      outside the Vite + tsc include).
//
// 200 vs 4xx:
//
//   * 200 — event applied, idempotent re-fire, OR an event type we don't
//     act on (payment_link.expired, .cancelled, etc.). Razorpay stops
//     retrying once it sees 2xx, which is the correct behaviour for all
//     three.
//   * 400 — malformed JSON or missing required ids. Razorpay's dashboard
//     surfaces 4xx as a failed delivery; the operator needs to know.
//   * 401 — missing or invalid X-Razorpay-Signature. Indicates either a
//     misconfigured `RAZORPAY_WEBHOOK_SECRET` or an unauthenticated caller.
//   * 404 — signature valid + payload valid, but we have no record of the
//     plink_* id. Could be a Razorpay test event hitting a stale env;
//     surface it so it can be investigated.
//   * 5xx — unhandled. Razorpay retries on 5xx until a 2xx lands, so a
//     transient DB hiccup will be re-driven by Razorpay's retry policy.
//
// @ts-nocheck — this file is Deno, not part of the project's tsc include.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

import {
  processRazorpayWebhook,
  type ApplyPaymentPaidInput,
  type PaymentLookup,
  type ProcessRazorpayWebhookDeps,
} from '../../../src/lib/webhooks/razorpay.ts';

serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'method_not_allowed' });
  }

  const env = readEnv();
  if (!env.ok) return jsonResponse(500, { error: env.error });

  // 1) Capture the raw body BEFORE JSON.parse so the HMAC math runs over
  //    the exact byte sequence Razorpay signed.
  const rawBody = await req.text();

  // 2) Signature verification. Reject before reading any further headers /
  //    fields so we don't accidentally trust a value from an unverified
  //    request later.
  const headerSig = req.headers.get('x-razorpay-signature') ?? '';
  if (!headerSig) return jsonResponse(401, { error: 'missing_signature' });

  const sigOk = await verifyRazorpaySignature(rawBody, headerSig, env.value.webhookSecret);
  if (!sigOk) {
    console.error('razorpay-webhook: signature mismatch');
    return jsonResponse(401, { error: 'invalid_signature' });
  }

  // 3) Parse JSON. Anything past here is "verified caller content".
  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return jsonResponse(400, { error: 'invalid_json_body' });
  }

  const supabase = createClient(env.value.supabaseUrl, env.value.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const deps: ProcessRazorpayWebhookDeps = {
    findPaymentByLinkId: async (providerLinkId) => {
      // One round-trip: payments joined with members.current_expiry_date and
      // plans.duration_days via supabase-js relationship select.
      const { data, error } = await supabase
        .from('payments')
        .select(
          'id, status, member_id, plan_id, members:member_id ( current_expiry_date ), plans:plan_id ( duration_days )',
        )
        .eq('provider_link_id', providerLinkId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const memberRow = (data as any).members;
      const planRow = (data as any).plans;
      return {
        id: (data as any).id,
        status: (data as any).status,
        member_id: (data as any).member_id,
        plan_id: (data as any).plan_id ?? null,
        plan_duration_days: planRow?.duration_days ?? null,
        member_current_expiry_date: memberRow?.current_expiry_date ?? null,
      } as PaymentLookup;
    },
    applyPaymentPaid: async (input: ApplyPaymentPaidInput) => {
      // Single SQL function call. The function (migration 0010) does both
      // writes in one transaction and guards with `where status <> 'paid'`
      // so a race between our probe and our update is still safe.
      const { error } = await supabase.rpc('apply_payment_paid', {
        p_payment_id: input.paymentId,
        p_provider_payment_id: input.providerPaymentId,
        p_paid_on: input.paidOn,
        p_new_expiry: input.newExpiryDate,
      });
      if (error) throw error;
    },
    now: () => new Date(),
  };

  try {
    const result = await processRazorpayWebhook(deps, event);

    if (!result.ok) {
      const status =
        result.code === 'invalid_payload' ? 400 :
        result.code === 'payment_not_found' ? 404 :
        result.code === 'plan_missing' ? 422 :
        500;
      return jsonResponse(status, { error: result.code, message: result.message });
    }

    // All ok-paths are 200. `ignored_event` is intentionally a 200 so
    // Razorpay stops retrying non-paid events; the body lets the operator
    // see what we ignored if they ever check the delivery logs.
    return jsonResponse(200, result);
  } catch (e: any) {
    return jsonResponse(500, {
      error: 'unhandled',
      message: e instanceof Error ? e.message : String(e),
    });
  }
});

// ─── signature verification ────────────────────────────────────────────────

async function verifyRazorpaySignature(
  rawBody: string,
  signatureHex: string,
  secret: string,
): Promise<boolean> {
  if (!signatureHex || !secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const macBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const computed = bytesToHex(new Uint8Array(macBuffer));
  return timingSafeEqualHex(computed, signatureHex.toLowerCase());
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// ─── env ───────────────────────────────────────────────────────────────────

type EnvResult =
  | {
      ok: true;
      value: {
        supabaseUrl: string;
        serviceRoleKey: string;
        webhookSecret: string;
      };
    }
  | { ok: false; error: string };

function readEnv(): EnvResult {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const webhookSecret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');

  if (!supabaseUrl) return { ok: false, error: 'SUPABASE_URL is required.' };
  if (!serviceRoleKey) return { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is required.' };
  if (!webhookSecret) return { ok: false, error: 'RAZORPAY_WEBHOOK_SECRET is required.' };

  return { ok: true, value: { supabaseUrl, serviceRoleKey, webhookSecret } };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
