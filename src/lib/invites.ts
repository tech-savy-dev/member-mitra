// UI-side caller for the invite-user Edge Function (Step 14.6).
// Mirrors src/lib/sendPaymentLink.ts in structure: typed request shape,
// typed result with canonical error codes, FunctionsError unwrap into
// the structured body the Edge Function returned.

import { supabase } from './supabase';
import type { Role } from './permissions';

export type InviteUserRequest = {
  email: string;
  role: Role;
  fullName: string;
};

export type InviteUserSuccess = {
  invitedUserId: string | null;
  email: string;
  role: Role;
};

export type InviteUserErrorCode =
  | 'invalid_email'
  | 'invalid_role'
  | 'missing_full_name'
  | 'cannot_invite_self'
  | 'already_in_gym'
  | 'already_registered'
  | 'email_in_other_gym'
  | 'forbidden'
  | 'unauthorized'
  | 'invite_failed'
  | 'network'
  | 'unknown';

export type InviteUserError = { code: InviteUserErrorCode; message: string };

export type InviteUserResult =
  | { ok: true; data: InviteUserSuccess }
  | { ok: false; error: InviteUserError };

const KNOWN_CODES: ReadonlyArray<InviteUserErrorCode> = [
  'invalid_email',
  'invalid_role',
  'missing_full_name',
  'cannot_invite_self',
  'already_in_gym',
  'already_registered',
  'email_in_other_gym',
  'forbidden',
  'invite_failed',
];

const FUNCTION_NAME = 'invite-user';

const FRIENDLY: Record<InviteUserErrorCode, string> = {
  invalid_email: 'Enter a valid email address.',
  invalid_role: 'Pick a role (owner, manager, or staff).',
  missing_full_name: "Enter the invitee's full name.",
  cannot_invite_self: "You can't invite yourself.",
  already_in_gym: 'That email is already a member of your gym.',
  already_registered:
    'That email already has an account. Ask them to sign in directly, or pick a different email.',
  email_in_other_gym:
    'That email is already attached to another gym. They need to leave their current gym before they can join yours.',
  forbidden: "You don't have permission to invite teammates.",
  unauthorized: 'Please sign in again.',
  invite_failed: "We couldn't send the invite right now. Try again.",
  network: 'Network request failed. Check your connection and retry.',
  unknown: 'Something went wrong. Please try again.',
};

function narrowCode(raw: unknown): InviteUserErrorCode {
  if (typeof raw !== 'string') return 'unknown';
  return (KNOWN_CODES as ReadonlyArray<string>).includes(raw)
    ? (raw as InviteUserErrorCode)
    : 'unknown';
}

async function safeJson(r: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await r.text();
    if (!text) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function messageFor(code: InviteUserErrorCode, body: Record<string, unknown> | null): string {
  if (body && typeof body.message === 'string' && body.message.trim()) return body.message;
  return FRIENDLY[code];
}

export async function inviteUser(input: InviteUserRequest): Promise<InviteUserResult> {
  try {
    const { data, error } = await supabase.functions.invoke<unknown>(FUNCTION_NAME, {
      body: { email: input.email, role: input.role, fullName: input.fullName },
    });

    if (error) {
      const ctx = (error as { context?: unknown }).context;
      const response = ctx instanceof Response ? ctx : null;
      if (response) {
        const body = await safeJson(response);
        if (response.status === 401) {
          return {
            ok: false,
            error: { code: 'unauthorized', message: messageFor('unauthorized', body) },
          };
        }
        const code = narrowCode(body?.error);
        return { ok: false, error: { code, message: messageFor(code, body) } };
      }
      return { ok: false, error: { code: 'network', message: error.message || FRIENDLY.network } };
    }

    if (
      !data ||
      typeof data !== 'object' ||
      (data as Record<string, unknown>).ok !== true
    ) {
      return { ok: false, error: { code: 'unknown', message: FRIENDLY.unknown } };
    }
    const d = data as Record<string, unknown>;
    return {
      ok: true,
      data: {
        invitedUserId: typeof d.invitedUserId === 'string' ? d.invitedUserId : null,
        email: typeof d.email === 'string' ? d.email : input.email,
        role: (typeof d.role === 'string' ? d.role : input.role) as Role,
      },
    };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'network',
        message: e instanceof Error ? e.message : FRIENDLY.network,
      },
    };
  }
}
