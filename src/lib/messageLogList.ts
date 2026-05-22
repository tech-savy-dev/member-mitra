// List read for `/reminders`. Mirrors `paymentsList.ts`: read-only, no input,
// typed Result, joined projection in one round-trip.
//
// The `/reminders` page surfaces what the WhatsApp side of the app has done
// recently -- expiry reminders (step 6), payment links (step 7.4), cash
// receipts (step 9.1), and the upcoming owner daily summary (step 10). Each
// row is a message_log entry; the joined member name lets the page render
// "Asha Patel — Payment link — Sent" without a second supabase round-trip.
//
// Sort: `sent_at desc`. Operator's first question is always "what just
// happened" -- most recent first matches the dashboard / activity-feed UX.

import { supabase } from './supabase';
import type { MessageLogWithRefs } from '../types/models';

export type MessageLogListErrorCode = 'network' | 'forbidden' | 'unknown';

export type MessageLogListError = { code: MessageLogListErrorCode; message: string };

export type MessageLogListResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: MessageLogListError };

function err(code: MessageLogListErrorCode, message: string): MessageLogListError {
  return { code, message };
}

function mapPostgresError(code: string | undefined, message: string | undefined): MessageLogListError {
  const m = (message ?? '').toLowerCase();
  if (code === '42501' || m.includes('row-level security')) {
    return err('forbidden', "You can't read message log entries for this gym.");
  }
  return err('unknown', message ?? 'Could not load reminders.');
}

export async function listMessageLog(): Promise<MessageLogListResult<MessageLogWithRefs[]>> {
  try {
    const { data, error } = await supabase
      .from('message_log')
      .select(
        // member_id is NOT NULL on message_log (migration 0007), so the
        // singular relationship select returns a populated `members` shape
        // unless the member was deleted between log-write and read.
        // CASCADE on members.delete clears message_log rows along with
        // payments, so in practice `members` is always present -- but we
        // still type it as nullable to mirror PaymentWithRefs.
        `id, gym_id, member_id, type, status, sent_at, sent_on,
         provider_message_id, error, created_at,
         members:member_id ( name )`,
      )
      .order('sent_at', { ascending: false })
      .limit(200);
    if (error) {
      return { ok: false, error: mapPostgresError(error.code, error.message) };
    }
    return { ok: true, data: (data ?? []) as unknown as MessageLogWithRefs[] };
  } catch (e) {
    return {
      ok: false,
      error: err('network', e instanceof Error ? e.message : 'Network request failed.'),
    };
  }
}
