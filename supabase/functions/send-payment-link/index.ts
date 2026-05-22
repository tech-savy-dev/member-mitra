// Supabase Edge Function: send-payment-link
//
// Authenticated entrypoint (Step 7.3) that the UI (Step 7.4) POSTs to with
// { memberId, planId }. Resolves the caller's gym from `profiles.gym_id`,
// hands the (gymId, memberId, planId) triple to the pure orchestrator in
// `src/lib/payments.ts`, and returns the new (or reused) Razorpay short_url
// alongside the payment row id.
//
// Why this lives in an Edge Function and NOT the browser:
//   CLAUDE.md §7 forbids the Razorpay key secret from shipping to the
//   frontend. `generatePaymentLink` from `src/lib/payments/` uses HTTP basic
//   auth with that secret -- calling it from React would leak the key.
//   The orchestrator runs here under the service-role key + Razorpay secret
//   (both Deno env), and only the resulting short_url is handed back to the
//   browser.
//
// Auth model: we extract the caller's JWT from the `Authorization` header,
// look up their `auth.users` row, then read `profiles.gym_id` to scope every
// downstream query. Cross-gym attempts (operator-from-A sending a link for
// member-of-B) are rejected by the orchestrator's `plan_member_gym_mismatch`
// check, and the DB-side cross-gym trigger on `payments` is the final
// backstop.
//
// HANDOVER 7.2 noted that the partial unique index on (gym_id, reference_id)
// is the source of truth for idempotency. The orchestrator's
// `unique_violation` handling depends on the DB throwing a specific Postgres
// error code (23505). The supabase-js client surfaces that as `error.code`;
// we narrow that into the `InsertOutcome` discriminated union the
// orchestrator expects.
//
// Import-path note: relative imports reach into ../../../src/lib/* to reuse
// the same modules our vitest suite covers. Same pattern as send-reminders.
//
// @ts-nocheck — this file is Deno, not part of the project's tsc include.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

import {
  sendPaymentLink,
  type ExistingPaymentRow,
  type GymRow,
  type InsertOutcome,
  type MemberRow,
  type PaymentInsert,
  type PlanRow,
  type SendPaymentLinkInput,
} from '../../../src/lib/payments.ts';
import {
  generatePaymentLink,
  type PaymentsEnv,
} from '../../../src/lib/payments/index.ts';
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

  // Auth: parse the caller's JWT, resolve their auth.users.id, then read
  // profiles.gym_id. Service-role client below uses that gym_id as the
  // tenant boundary for every read/write.
  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return jsonResponse(401, { error: 'missing_bearer_token' });

  const authClient = createClient(env.value.supabaseUrl, env.value.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: userData, error: userErr } = await authClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return jsonResponse(401, { error: 'invalid_token' });
  }

  const supabase = createClient(env.value.supabaseUrl, env.value.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // profiles.gym_id is the tenant key; without it the caller has no gym to
  // act under. Edge cases (profile row missing, gym deleted) return 403 so
  // the UI can prompt re-onboarding rather than retrying.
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

  // Body parsing.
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

  const input: SendPaymentLinkInput = { gymId, memberId, planId };

  const paymentsEnv: PaymentsEnv = {
    driver: env.value.paymentsDriver,
    razorpayKeyId: env.value.razorpayKeyId,
    razorpayKeySecret: env.value.razorpayKeySecret,
  };
  const messagingEnv: MessagingEnv = {
    driver: env.value.messagingDriver,
    aisensyApiKey: env.value.aisensyApiKey,
  };

  try {
    const result = await sendPaymentLink(
      {
        paymentsEnv,
        messagingEnv,
        fetchMember: async (gid, mid) => {
          const { data, error } = await supabase
            .from('members')
            .select('id, gym_id, name, phone, email')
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
        findExistingPayment: async (gid, refId) => {
          const { data, error } = await supabase
            .from('payments')
            .select('id, status, short_url, expires_at')
            .eq('gym_id', gid)
            .eq('reference_id', refId)
            .maybeSingle();
          if (error) throw error;
          return (data ?? null) as ExistingPaymentRow | null;
        },
        insertPayment: async (payload: PaymentInsert): Promise<InsertOutcome> => {
          const { data, error } = await supabase
            .from('payments')
            .insert(payload)
            .select('id')
            .single();
          if (error) {
            // Postgres 23505 = unique_violation. The partial unique index
            // on (gym_id, reference_id) is the orchestrator's race recovery
            // hook -- narrow the error here so the orchestrator can branch
            // on `reason: 'unique_violation'` without seeing raw SQL codes.
            if ((error as any).code === '23505') {
              return { ok: false, reason: 'unique_violation' };
            }
            throw error;
          }
          return { ok: true, id: data.id as string };
        },
        generatePaymentLink,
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
        500;
      return jsonResponse(status, {
        error: result.code,
        message: result.message,
        ...(result.details ? { details: result.details } : {}),
      });
    }

    return jsonResponse(200, {
      shortUrl: result.shortUrl,
      paymentId: result.paymentId,
      reused: result.reused,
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
        paymentsDriver: 'razorpay' | 'stub';
        razorpayKeyId: string;
        razorpayKeySecret: string;
        messagingDriver: 'aisensy' | 'stub';
        aisensyApiKey: string;
      };
    }
  | { ok: false; error: string };

function readEnv(): EnvResult {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const paymentsDriver = (Deno.env.get('PAYMENTS_DRIVER') ?? 'razorpay') as 'razorpay' | 'stub';
  const razorpayKeyId = Deno.env.get('RAZORPAY_KEY_ID') ?? '';
  const razorpayKeySecret = Deno.env.get('RAZORPAY_KEY_SECRET') ?? '';
  const messagingDriver = (Deno.env.get('MESSAGING_DRIVER') ?? 'aisensy') as 'aisensy' | 'stub';
  const aisensyApiKey = Deno.env.get('AISENSY_API_KEY') ?? '';

  if (!supabaseUrl) return { ok: false, error: 'SUPABASE_URL is required.' };
  if (!serviceRoleKey) return { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is required.' };
  if (!anonKey) return { ok: false, error: 'SUPABASE_ANON_KEY is required.' };
  if (paymentsDriver === 'razorpay' && (!razorpayKeyId || !razorpayKeySecret)) {
    return {
      ok: false,
      error: 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required when PAYMENTS_DRIVER=razorpay.',
    };
  }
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
      paymentsDriver,
      razorpayKeyId,
      razorpayKeySecret,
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
