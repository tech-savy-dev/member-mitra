// Supabase Edge Function: send-daily-summary
//
// End-of-day cron entrypoint (registered via pg_cron in Step 10.1.d) that
// walks every gym, computes the day's activity summary, and fires a single
// WhatsApp message to the gym owner via the AiSensy adapter. All non-trivial
// logic lives in src/lib/dailySummary so the vitest suite (orchestrator +
// driver + template + resolver) covers every branch; this file is the thin
// glue: env reads, service-role client, dep wiring, JSON response.
//
// Sibling of supabase/functions/send-reminders/index.ts -- same shape, same
// dep-injection style, same "200 on per-gym failure" contract. The seven
// deps below fulfil `ProcessDailySummaryDeps` from
// src/lib/dailySummary/processDailySummary.ts.
//
// Optional `?date=YYYY-MM-DD` query param backfills a specific day. Default
// is today in Asia/Kolkata. Validation is regex + Date.UTC round-trip so
// shapes like 2026-13-40 are rejected before they hit Supabase. Useful
// when ops realised the cron didn't fire yesterday and wants to backfill
// without hand-crafting SQL.
//
// CLAUDE.md sec. 7: service-role key NEVER ships to the frontend. Read here
//   from Deno.env and used only inside this function.
// CLAUDE.md sec. 12 step 10: Owner's Daily Summary end-of-day report.
// CLAUDE.md sec. 8 (Asia/Kolkata default v1): asOfDate is computed in IST.
// HANDOVER.md "Sub-step 10.1.c.iii": locked-decisions table.
//
// Import-path note: relative imports reach into ../../../src/lib/* so the
// edge function reuses the same modules vitest covers. Supabase's Deno
// bundler accepts out-of-tree imports in current CLI versions; if a future
// CLI release rejects them we copy the modules into `_shared/` (same
// fallback documented in send-reminders/index.ts).
//
// @ts-nocheck — this file is Deno, not part of the project's tsc include.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

import {
  formatOwnerDailySummaryTemplate,
  ownerRecipientFromGym,
  processDailySummary,
  type DailySummaryLogEntry,
  type GymSummary,
  type PaidPaymentRow,
} from '../../../src/lib/dailySummary/index.ts';
import {
  sendMessage,
  type MessagingEnv,
  type MessagingResult,
  type Recipient,
  type SentMessage,
} from '../../../src/lib/messaging/index.ts';

// Same fan-out batch size as send-reminders. Gyms are independent within a
// batch; Promise.all in processDailySummary keeps the wall-clock low.
const DAILY_SUMMARY_BATCH_SIZE = 50;

serve(async (req) => {
  const env = readEnv();
  if (!env.ok) return jsonResponse(400, { error: env.error });

  const url = new URL(req.url);
  const asOfDateResult = resolveAsOfDate(url.searchParams.get('date'));
  if (!asOfDateResult.ok) return jsonResponse(400, { error: asOfDateResult.error });
  const asOfDate = asOfDateResult.value;

  const supabase = createClient(env.value.supabaseUrl, env.value.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const messagingEnv: MessagingEnv = {
    driver: env.value.messagingDriver,
    aisensyApiKey: env.value.aisensyApiKey,
  };

  try {
    const report = await processDailySummary({
      asOfDate,
      batchSize: DAILY_SUMMARY_BATCH_SIZE,

      // Service-role bypasses RLS so this scans every gym in one query.
      listGymIds: async () => {
        const { data, error } = await supabase.from('gyms').select('id');
        if (error) throw error;
        return (data ?? []).map((row: any) => row.id as string);
      },

      // Probe served by the partial dedupe index added in 0013
      // (message_log_daily_summary_dedupe_idx). Predicate must match the
      // index's WHERE clause exactly: (gym_id, type='daily_summary',
      // sent_on, status='sent').
      hasAlreadySentToday: async (gymId, sentOn) => {
        const { count, error } = await supabase
          .from('message_log')
          .select('id', { count: 'exact', head: true })
          .eq('gym_id', gymId)
          .eq('type', 'daily_summary')
          .eq('status', 'sent')
          .eq('sent_on', sentOn);
        if (error) throw error;
        return (count ?? 0) > 0;
      },

      // Placeholder ('+910000000000') from 0012 maps to null inside
      // ownerRecipientFromGym -- the orchestrator turns that into a
      // 'no_recipient' skip. Recipient.name is the gym name (the WhatsApp
      // template addresses the gym, not an unmodeled "owner full name").
      resolveOwnerRecipient: async (gymId) => {
        const { data, error } = await supabase
          .from('gyms')
          .select('owner_phone, name')
          .eq('id', gymId)
          .maybeSingle();
        if (error) throw error;
        if (!data) return null;
        return ownerRecipientFromGym({
          owner_phone: data.owner_phone as string,
          name: data.name as string,
        });
      },

      // Three sub-resolvers `computeGymSummary` (src/lib/dailySummary/index.ts)
      // calls in parallel. Each is a thin Supabase query under service-role.
      summaryDeps: {
        countMembersJoinedOn: async (gymId, dateYMD) => {
          const { count, error } = await supabase
            .from('members')
            .select('id', { count: 'exact', head: true })
            .eq('gym_id', gymId)
            .eq('joined_on', dateYMD);
          if (error) throw error;
          return count ?? 0;
        },
        fetchPaidPaymentsOn: async (gymId, dateYMD) => {
          // Project only the columns aggregatePaid consumes -- amount_paise
          // + method -- per CLAUDE.md sec. 9 perf.
          const { data, error } = await supabase
            .from('payments')
            .select('amount_paise, method')
            .eq('gym_id', gymId)
            .eq('status', 'paid')
            .eq('paid_on', dateYMD);
          if (error) throw error;
          return (data ?? []) as PaidPaymentRow[];
        },
        countExpiringInWindow: async (gymId, fromYMD, throughYMD) => {
          // Predicate mirrors isExpiringInDays() in src/utils/members.ts:
          //   inclusive [from, through], status != 'paused', non-null expiry.
          // Matches what the reminder cron in send-reminders/index.ts uses
          // so the two crons agree on "expiring soon".
          const { count, error } = await supabase
            .from('members')
            .select('id', { count: 'exact', head: true })
            .eq('gym_id', gymId)
            .neq('status', 'paused')
            .not('current_expiry_date', 'is', null)
            .gte('current_expiry_date', fromYMD)
            .lte('current_expiry_date', throughYMD);
          if (error) throw error;
          return count ?? 0;
        },
      },

      // Template assembly stays inside the `send` dep so the orchestrator
      // stays template-agnostic. Same adapter boundary as processReminders.
      send: async (
        to: Recipient,
        summary: GymSummary,
      ): Promise<MessagingResult<SentMessage>> => {
        const template = formatOwnerDailySummaryTemplate(summary);
        return sendMessage(messagingEnv, to, template);
      },

      // member_id is hard-coded null here -- daily_summary rows have no
      // member. The 0013 trigger (enforce_message_log_member_gym) early-
      // returns on type='daily_summary' so this insert passes its FK
      // defense without weakening the reminder/receipt rows' defense.
      recordLog: async (entry: DailySummaryLogEntry) => {
        const { error } = await supabase.from('message_log').insert({
          gym_id: entry.gym_id,
          member_id: null,
          type: entry.type,
          status: entry.status,
          error: entry.error,
          provider_message_id: entry.provider_message_id,
          sent_on: entry.sent_on,
        });
        if (error) throw error;
      },
    });

    // Scraped from Supabase logs. JSON-stringified so log search ("filter
    // by 'totalGyms'") works without parsing prose. Mirrors send-reminders.
    console.log(JSON.stringify(report));

    // 200 even when individual sends failed -- per-gym isolation is the
    // whole point. report.failed[] is the actionable signal; a non-200
    // would force callers to parse both the HTTP status and the body.
    return jsonResponse(200, report);
  } catch (e: any) {
    // Unhandled DB / network errors (e.g. listGymIds rejected). pg_cron
    // sees the non-2xx and the run is dropped; the next firing retries.
    // Per-gym handler errors are caught inside processDailySummary and
    // do NOT land here.
    return jsonResponse(500, {
      error: 'unhandled',
      message: e instanceof Error ? e.message : String(e),
    });
  }
});

type EnvResult =
  | { ok: true; value: {
      supabaseUrl: string;
      serviceRoleKey: string;
      aisensyApiKey: string;
      messagingDriver: 'aisensy' | 'stub';
    } }
  | { ok: false; error: string };

function readEnv(): EnvResult {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const messagingDriver = (Deno.env.get('MESSAGING_DRIVER') ?? 'aisensy') as
    | 'aisensy'
    | 'stub';
  const aisensyApiKey = Deno.env.get('AISENSY_API_KEY') ?? '';

  if (!supabaseUrl) return { ok: false, error: 'SUPABASE_URL is required.' };
  if (!serviceRoleKey) {
    return { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is required.' };
  }
  // Stub driver is allowed to run without an AiSensy key (used for 10.1.d
  // local e2e parity with the reminder cron).
  if (messagingDriver === 'aisensy' && !aisensyApiKey) {
    return {
      ok: false,
      error: 'AISENSY_API_KEY is required when MESSAGING_DRIVER=aisensy.',
    };
  }

  return {
    ok: true,
    value: { supabaseUrl, serviceRoleKey, aisensyApiKey, messagingDriver },
  };
}

type AsOfDateResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

// Returns today-in-IST when ?date= is absent; else the validated override.
// Two-stage validation rejects (a) shape mismatches via regex and (b)
// impossible calendar dates (2026-02-30, 2026-13-01) via a Date.UTC round-
// trip. Both shapes pass at face value before this hits the DB.
function resolveAsOfDate(dateParam: string | null): AsOfDateResult {
  if (dateParam === null || dateParam === '') {
    return { ok: true, value: istTodayYMD() };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return {
      ok: false,
      error: `?date= must be YYYY-MM-DD, got "${dateParam}"`,
    };
  }
  const [y, m, d] = dateParam.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (
    back.getUTCFullYear() !== y ||
    back.getUTCMonth() !== m - 1 ||
    back.getUTCDate() !== d
  ) {
    return {
      ok: false,
      error: `?date= "${dateParam}" is not a valid calendar date`,
    };
  }
  return { ok: true, value: dateParam };
}

// "Today" in IST as YYYY-MM-DD. CLAUDE.md sec. 8: v1 defaults to
// Asia/Kolkata. en-CA is the standard locale trick for YYYY-MM-DD output
// (the reminder cron uses the identical idiom).
function istTodayYMD(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
