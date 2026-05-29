// Team management for the gym -- list / promote+demote / remove
// profile rows in the caller's gym. RLS limits visibility + writes to
// the caller's gym; the last-owner trigger (migration 0018) blocks
// demoting the only owner.

import { supabase } from './supabase';
import { safe, type CanonicalError } from './safeFetch';
import type { Profile } from '../types/models';
import type { Role } from './permissions';

export type ProfilesErrorCode =
  | 'missing_field'
  | 'invalid_role'
  | 'last_owner'
  | 'forbidden'
  | 'not_found'
  | 'network'
  | 'unknown';

export type ProfilesError = { code: ProfilesErrorCode; message: string };
export type ProfilesResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ProfilesError };

function err(code: ProfilesErrorCode, message: string): ProfilesError {
  return { code, message };
}

// Postgres errcode 23514 (check_violation) is reused by the
// last-owner trigger -- migration 0018's RAISE uses that errcode so
// the lib can surface a meaningful UI message instead of the raw
// "cannot remove the last owner of gym X" string. Detect by message
// pattern as a belt-and-suspenders (errcode mapping in safeFetch
// buckets 23514 into check_violation).
function isLastOwner(message: string | undefined): boolean {
  return Boolean(message && /last owner/i.test(message));
}

function toProfilesError(c: CanonicalError): ProfilesError {
  if (isLastOwner(c.message)) {
    return err(
      'last_owner',
      'This gym needs at least one owner. Promote another teammate to owner first.',
    );
  }
  switch (c.code) {
    case 'forbidden':
      return err('forbidden', "You can't change this teammate.");
    case 'not_found':
      return err('not_found', 'Teammate not found.');
    case 'network':
      return err('network', c.message);
    case 'check_violation':
      // CHECK on profiles.role catches a bad role string before RLS,
      // but the lib validators above this layer should make that
      // unreachable in practice.
      return err('invalid_role', 'Invalid role.');
    case 'unique_violation':
    case 'unknown':
      return err('unknown', 'Something went wrong. Please try again.');
  }
}

export async function listTeam(): Promise<ProfilesResult<Profile[]>> {
  const r = await safe<Profile[]>(() =>
    supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: true }),
  );
  if (!r.ok) return { ok: false, error: toProfilesError(r.error) };
  return { ok: true, data: r.data ?? [] };
}

// Demote/promote: change the role on an existing profile in the same
// gym. RLS already restricts writes to "id = auth.uid()" by default
// (see 0002_rls_policies.sql) -- to allow owners to edit OTHER members
// of their gym, we add an RBAC-aware policy (migration 0020).
export async function updateTeamRole(
  profileId: string,
  newRole: Role,
): Promise<ProfilesResult<Profile>> {
  if (!profileId) return { ok: false, error: err('missing_field', 'Teammate id is required.') };
  if (!newRole) return { ok: false, error: err('missing_field', 'Role is required.') };
  if (!['owner', 'manager', 'staff'].includes(newRole)) {
    return { ok: false, error: err('invalid_role', 'Role must be owner, manager, or staff.') };
  }

  const r = await safe<Profile>(() =>
    supabase
      .from('profiles')
      .update({ role: newRole })
      .eq('id', profileId)
      .select()
      .single(),
  );
  if (!r.ok) return { ok: false, error: toProfilesError(r.error) };
  if (!r.data) return { ok: false, error: err('not_found', 'Teammate not found.') };
  return { ok: true, data: r.data };
}

// Remove from team via the `remove-teammate` Edge Function.
//
// We can't delete the auth.users row from the browser -- that requires
// the service-role key (CLAUDE.md §7). A plain profiles.delete() from
// the client only deletes the profile row, leaving an orphan auth.users
// row that blocks re-inviting the same email later (Supabase rejects
// the second invite with "User already registered"). Routing through
// the edge function lets us call auth.admin.deleteUser, whose
// FK cascade atomically removes both the auth.users row AND the
// profile, AND fires the last-owner trigger (migration 0018) on the
// cascade -- so the only-owner safety check still applies.
export async function removeTeammate(
  profileId: string,
): Promise<ProfilesResult<null>> {
  if (!profileId) return { ok: false, error: err('missing_field', 'Teammate id is required.') };

  try {
    const { data, error } = await supabase.functions.invoke<unknown>(
      'remove-teammate',
      { body: { profileId } },
    );

    if (error) {
      const ctx = (error as { context?: unknown }).context;
      const response = ctx instanceof Response ? ctx : null;
      if (response) {
        const text = await response.text();
        let body: Record<string, unknown> | null = null;
        try {
          body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
        } catch {
          // non-JSON error body -- fall through to generic message
        }
        const code = typeof body?.error === 'string' ? body.error : '';
        if (code === 'last_owner') {
          return {
            ok: false,
            error: err(
              'last_owner',
              typeof body?.message === 'string'
                ? body.message
                : 'This gym needs at least one owner. Promote another teammate to owner first.',
            ),
          };
        }
        if (code === 'not_found') {
          return { ok: false, error: err('not_found', 'Teammate not found.') };
        }
        if (code === 'forbidden' || response.status === 403) {
          return { ok: false, error: err('forbidden', "You can't remove this teammate.") };
        }
        return {
          ok: false,
          error: err(
            'unknown',
            typeof body?.message === 'string' && body.message
              ? body.message
              : 'Something went wrong. Please try again.',
          ),
        };
      }
      return { ok: false, error: err('network', error.message || 'Network request failed.') };
    }

    if (!data || typeof data !== 'object' || (data as Record<string, unknown>).ok !== true) {
      return { ok: false, error: err('unknown', 'Edge function returned an unexpected response.') };
    }
    return { ok: true, data: null };
  } catch (e) {
    return {
      ok: false,
      error: err(
        'network',
        e instanceof Error ? e.message : 'Network request failed.',
      ),
    };
  }
}
