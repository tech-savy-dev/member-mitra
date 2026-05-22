// Supabase Edge Function: record-cash-payment
//
// Authenticated entrypoint (Step 9.1) that the UI POSTs to with
// { memberId, planId }. Resolves the caller's gym from `profiles.gym_id`,
// hands the (gymId, memberId, planId) triple to the pure orchestrator in
// `src/lib/cashPayments.ts`, and returns the inserted payment id along with
// the new expiry date.
//
// Why this lives in an Edge Function (and NOT inline in the browser):
//   CLAUDE.md §7 forbids the AiSensy API key from shipping to the frontend.
//   The cash flow sends a `cash_receipt` WhatsApp template, which means a
//   server-side leg is mandatory -- otherwise we'd need to ship the AiSensy
//   key (or an unrestricted send-message proxy) into the browser bundle.
//
// Auth model: identical to send-payment-link. Caller's JWT is parsed for
// `auth.users.id`, then `profiles.gym_id` becomes the tenant scope.
//
// IMPORTANT: the RPC to `record_cash_payment_paid` MUST be called via the
// AUTH-BOUND client (the one carrying the caller's JWT), NOT the service-role
// client. The SQL function checks `current_gym_id() = p_gym_id` inline, and
// `current_gym_id()` resolves through `auth.uid()` -> profiles.gym_id. Under
// service-role, `auth.uid()` is NULL, `current_gym_id()` returns NULL, the
// tenant gate raises. Under the caller's JWT, both resolve correctly.
//
// The READS (members / plans / gyms) use the SERVICE-ROLE client to bypass
// RLS -- same approach as send-payment-link, cheaper than re-checking each
// row. We still pass `gymId` explicitly on every filter as defense in depth.
//
// Import-path note: relative imports reach into ../../../src/lib/* to reuse
// the same modules our vitest suite covers (pattern #37).
//
// @ts-nocheck — this file is Deno, not part of the project's tsc include.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

import {
  recordCashPayment,
  type GymRow,
  type MemberRow,
  type PlanRow,
  type RecordCashPaymentInput,
  type RecordCashPaymentRpcInput,
} from '../../../src/lib/cashPayments.ts';
import {
  sendMessage,
  type MessagingEnv,
} from '../../../src/lib/messaging/index.ts';

serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'method_not_allowed' });
  }

  const env = readEnv();
  if (!env.ok) return jsonResponse(400, { error: env.error });

  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return jsonResponse(401, { error: 'missing_bearer_token' });

  // authClient = anon key + caller's JWT. Use for the RPC so auth.uid() is
  // populated inside record_cash_payment_paid().
  const authClient = createClient(env.value.supabaseUrl, env.value.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: userData, error: userErr } = await authClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return jsonResponse(401, { error: 'invalid_token' });
  }

  // Service-role for the reads -- bypasses RLS, cheaper. Still gym_id-filtered.
  const supabase = createClient(env.value.supabaseUrl, env.value.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: profile, error: profileErr } = await supabase
    .from('profiles')
    .select('gym_id')
    .eq('id', userData.user.id)
    .maybeSingle();
  if (profileErr) {
    return jsonResponse(500, { error: 'profile_lookup_failed', message: profileErr.message });
  }
  if (!profile?.gym_id) {
    return jsonResponse(403, { error: 'no_gym_for_user' });
  }
  const gymId = profile.gym_id as string;

  let body: any = null;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(400, { error: 'invalid_json_body' });
  }
  if (!body || typeof body !== 'object') {
    return jsonResponse(400, { error: 'invalid_json_body' });
  }
  const memberId = typeof body.memberId === 'string' ? body.memberId : '';
  const planId = typeof body.planId === 'string' ? body.planId : '';
  if (!memberId || !planId) {
    return jsonResponse(400, { error: 'missing_member_or_plan_id' });
  }

  const input: RecordCashPaymentInput = { gymId, memberId, planId };

  const messagingEnv: MessagingEnv = {
    driver: env.value.messagingDriver,
    aisensyApiKey: env.value.aisensyApiKey,
  };

  try {
    const result = await recordCashPayment(
      {
        messagingEnv,
        fetchMember: async (gid, mid) => {
          const { data, error } = await supabase
            .from('members')
            .select('id, gym_id, name, phone, current_expiry_date')
            .eq('gym_id', gid)
            .eq('id', mid)
            .maybeSingle();
          if (error) throw error;
          return (data ?? null) as MemberRow | null;
        },
        fetchPlan: async (gid, pid) => {
          const { data, error } = await supabase
            .from('plans')
            .select('id, gym_id, name, duration_days, price')
            .eq('gym_id', gid)
            .eq('id', pid)
            .maybeSingle();
          if (error) throw error;
          return (data ?? null) as PlanRow | null;
        },
        fetchGym: async (gid) => {
          const { data, error } = await supabase
            .from('gyms')
            .select('id, currency')
            .eq('id', gid)
            .maybeSingle();
          if (error) throw error;
          return (data ?? null) as GymRow | null;
        },
        recordCashPayment: async (rpcInput: RecordCashPaymentRpcInput) => {
          // CRITICAL: authClient (user's JWT), NOT service-role. See top-of-file
          // note. The SQL function's inline current_gym_id() check depends on
          // auth.uid(); service-role has no auth.uid() and the gate raises.
          const { data, error } = await authClient.rpc('record_cash_payment_paid', {
            p_gym_id: rpcInput.gymId,
            p_member_id: rpcInput.memberId,
            p_plan_id: rpcInput.planId,
            p_amount_paise: rpcInput.amountPaise,
            p_currency: rpcInput.currency,
            p_paid_on: rpcInput.paidOn,
            p_new_expiry: rpcInput.newExpiry,
          });
          if (error) throw new Error(error.message);
          if (typeof data !== 'string') {
            throw new Error('record_cash_payment_paid did not return a payment id');
          }
          return { paymentId: data };
        },
        sendMessage,
        now: () => new Date(),
      },
      input,
    );

    if (!result.ok) {
      const status =
        result.code === 'invalid_input' ? 400 :
        result.code === 'member_not_found' ? 404 :
        result.code === 'plan_not_found' ? 404 :
        result.code === 'gym_not_found' ? 404 :
        result.code === 'plan_member_gym_mismatch' ? 403 :
        result.code === 'record_failed' ? 500 :
        500;
      return jsonResponse(status, {
        error: result.code,
        message: result.message,
      });
    }

    return jsonResponse(200, {
      paymentId: result.paymentId,
      paidOn: result.paidOn,
      newExpiry: result.newExpiry,
      amountPaise: result.amountPaise,
      currency: result.currency,
      whatsappSent: result.whatsappSent,
      whatsappError: result.whatsappError,
    });
  } catch (e: any) {
    return jsonResponse(500, {
      error: 'unhandled',
      message: e instanceof Error ? e.message : String(e),
    });
  }
});

type EnvResult =
  | {
      ok: true;
      value: {
        supabaseUrl: string;
        serviceRoleKey: string;
        anonKey: string;
        messagingDriver: 'aisensy' | 'stub';
        aisensyApiKey: string;
      };
    }
  | { ok: false; error: string };

function readEnv(): EnvResult {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const messagingDriver = (Deno.env.get('MESSAGING_DRIVER') ?? 'aisensy') as 'aisensy' | 'stub';
  const aisensyApiKey = Deno.env.get('AISENSY_API_KEY') ?? '';

  if (!supabaseUrl) return { ok: false, error: 'SUPABASE_URL is required.' };
  if (!serviceRoleKey) return { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is required.' };
  if (!anonKey) return { ok: false, error: 'SUPABASE_ANON_KEY is required.' };
  if (messagingDriver === 'aisensy' && !aisensyApiKey) {
    return {
      ok: false,
      error: 'AISENSY_API_KEY is required when MESSAGING_DRIVER=aisensy.',
    };
  }

  return {
    ok: true,
    value: {
      supabaseUrl,
      serviceRoleKey,
      anonKey,
      messagingDriver,
      aisensyApiKey,
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
