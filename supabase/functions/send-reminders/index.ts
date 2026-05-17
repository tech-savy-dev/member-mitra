// Supabase Edge Function: send-reminders
//
// Daily cron entrypoint (registered via pg_cron in Step 6.3) that walks every
// member expiring in the next 7 days and fires a WhatsApp reminder via the
// AiSensy adapter. All non-trivial logic lives in src/lib/reminders so the
// vitest suite can exercise it without Deno; this file is the thin glue:
// env reads, service-role client, dep wiring, JSON response.
//
// CLAUDE.md §7: service-role key NEVER ships to the frontend. It is read
// here from Deno.env and used only inside this function.
// CLAUDE.md §12 step 6: batches of 50 with idempotency.
// HANDOVER 6.2: dedupe predicate matches isExpiringInDays() in
// src/utils/members.ts -- inclusive [today, today + 7], status != 'paused'.
//
// Import-path note for resume: the relative imports below reach into
// ../../../src/lib/* so this function reuses the same modules our vitest
// covers. Supabase's Deno bundler (`supabase functions deploy`) accepts
// out-of-tree imports in current CLI versions; if a future CLI release
// rejects them we copy the modules into `_shared/` per HANDOVER §6.2 #6.
// First validation point is Step 6.4's local `supabase functions serve`.
//
// @ts-nocheck — this file is Deno, not part of the project's tsc include.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

import {
  processReminders,
  formatReminderTemplate,
  type ExpiringMember,
  type LogEntry,
} from '../../../src/lib/reminders/index.ts';
import {
  sendMessage,
  type MessagingEnv,
  type MessagingResult,
  type SentMessage,
} from '../../../src/lib/messaging/index.ts';

const REMINDER_WINDOW_DAYS = 7;

serve(async (_req) => {
  const env = readEnv();
  if (!env.ok) return jsonResponse(400, { error: env.error });

  const supabase = createClient(env.value.supabaseUrl, env.value.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const todayYMD = istTodayYMD();
  const windowEnd = addDaysYMD(todayYMD, REMINDER_WINDOW_DAYS);

  const messagingEnv: MessagingEnv = {
    driver: env.value.messagingDriver,
    aisensyApiKey: env.value.aisensyApiKey,
  };

  try {
    const summary = await processReminders({
      todayYMD,
      batchSize: 50,
      fetchExpiring: async () => {
        // Predicate mirrors isExpiringInDays() in src/utils/members.ts:
        //   - current_expiry_date in [today, today + 7]   (inclusive)
        //   - status != 'paused'
        // Service-role bypasses RLS so we scan across every gym in one query.
        const { data, error } = await supabase
          .from('members')
          .select('id, gym_id, name, phone, current_expiry_date')
          .neq('status', 'paused')
          .not('current_expiry_date', 'is', null)
          .gte('current_expiry_date', todayYMD)
          .lte('current_expiry_date', windowEnd);
        if (error) throw error;
        return (data ?? []) as ExpiringMember[];
      },
      alreadySent: async (memberId, sentOn) => {
        const { count, error } = await supabase
          .from('message_log')
          .select('id', { count: 'exact', head: true })
          .eq('member_id', memberId)
          .eq('type', 'reminder')
          .eq('status', 'sent')
          .eq('sent_on', sentOn);
        if (error) throw error;
        return (count ?? 0) > 0;
      },
      send: async (member): Promise<MessagingResult<SentMessage>> => {
        const template = formatReminderTemplate(member);
        return sendMessage(
          messagingEnv,
          { phone: member.phone, name: member.name },
          template,
        );
      },
      recordLog: async (entry: LogEntry) => {
        const { error } = await supabase.from('message_log').insert(entry);
        if (error) throw error;
      },
    });

    return jsonResponse(200, summary);
  } catch (e: any) {
    // Unhandled DB / network errors -- pg_cron sees the non-2xx and the row
    // stays unprocessed; the next firing retries via idempotency.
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
  const messagingDriver = (Deno.env.get('MESSAGING_DRIVER') ?? 'aisensy') as 'aisensy' | 'stub';
  const aisensyApiKey = Deno.env.get('AISENSY_API_KEY') ?? '';

  if (!supabaseUrl) return { ok: false, error: 'SUPABASE_URL is required.' };
  if (!serviceRoleKey) return { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is required.' };
  // Stub driver is allowed to run without an AiSensy key (used for 6.4 e2e).
  if (messagingDriver === 'aisensy' && !aisensyApiKey) {
    return { ok: false, error: 'AISENSY_API_KEY is required when MESSAGING_DRIVER=aisensy.' };
  }

  return {
    ok: true,
    value: { supabaseUrl, serviceRoleKey, aisensyApiKey, messagingDriver },
  };
}

// "Today" in IST as YYYY-MM-DD. v1 hardcodes IST per CLAUDE.md §8 ("default
// to Asia/Kolkata for v1"); when multi-region lands we'll pass each gym's
// timezone instead of using one global value.
function istTodayYMD(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());
}

function addDaysYMD(date: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`addDaysYMD: malformed date ${date}`);
  const [, y, mo, d] = m;
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d)) + days * 86_400_000;
  const next = new Date(ms);
  const yy = next.getUTCFullYear().toString().padStart(4, '0');
  const mm = (next.getUTCMonth() + 1).toString().padStart(2, '0');
  const dd = next.getUTCDate().toString().padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
