// Supabase Edge Function: remove-teammate
//
// Step 14.6 follow-up. The Settings → Team Remove button POSTs
// { profileId } here. We:
//
//   1. Authenticate the caller via Authorization header (JWT).
//   2. Re-prove via has_permission() that the caller has
//      'settings.inviteUsers' (UI gate is UX, this is the boundary).
//   3. Refuse self-delete (id === caller id) -- prevents an owner from
//      accidentally evicting themselves. The DB-side profiles_delete_team
//      policy (migration 0020) already denies this; we surface it as a
//      clean 400 with a clear code rather than a generic RLS denial.
//   4. Confirm the target profile is in the caller's gym
//      (defense-in-depth against forged profileId).
//   5. Call auth.admin.deleteUser(profileId). The FK on
//      profiles.id → auth.users(id) with ON DELETE CASCADE removes the
//      profile row atomically, AND the last-owner trigger (0018) fires
//      during the cascade -- if the target is the only owner, the
//      whole operation rolls back at the DB layer and we surface
//      'last_owner'.
//
// Why an edge function (not a browser call):
//   auth.admin.deleteUser requires the service-role key, which MUST
//   stay server-side (CLAUDE.md §7).
//
// Why this is the cleanest pattern:
//   The previous lib code did a plain profiles.delete() from the
//   browser, leaving an orphaned auth.users row. The owner couldn't
//   re-invite the same email later because Supabase Auth already
//   knew about that user. Deleting via auth.admin.deleteUser removes
//   both the auth.users row AND the profile (via cascade), so a
//   future re-invite of the same email behaves like a clean signup.
//
// @ts-nocheck — Deno target.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'method_not_allowed' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse(500, { error: 'env_missing' });
  }

  // Caller auth.
  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return jsonResponse(401, { error: 'missing_bearer_token' });

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: userData, error: userErr } = await authClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return jsonResponse(401, { error: 'invalid_token' });
  }
  const callerId = userData.user.id;

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Permission re-check.
  const { data: allowed, error: permErr } = await admin.rpc('has_permission', {
    p_uid: callerId,
    p_key: 'settings.inviteUsers',
  });
  if (permErr) {
    return jsonResponse(500, { error: 'permission_check_failed', message: permErr.message });
  }
  if (!allowed) {
    return jsonResponse(403, { error: 'forbidden' });
  }

  // Caller's gym (for the same-gym check on the target).
  const { data: callerProfile, error: callerProfileErr } = await admin
    .from('profiles')
    .select('gym_id')
    .eq('id', callerId)
    .maybeSingle();
  if (callerProfileErr) {
    return jsonResponse(500, { error: 'profile_lookup_failed', message: callerProfileErr.message });
  }
  if (!callerProfile?.gym_id) {
    return jsonResponse(403, { error: 'no_gym_for_user' });
  }
  const callerGymId = callerProfile.gym_id as string;

  // Body.
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(400, { error: 'invalid_json_body' });
  }
  const profileId = typeof body?.profileId === 'string' ? body.profileId.trim() : '';
  if (!profileId) {
    return jsonResponse(400, { error: 'missing_profile_id' });
  }

  // No self-delete via this endpoint. Owner can sign out + reset password
  // separately if they want to abandon the account.
  if (profileId === callerId) {
    return jsonResponse(400, { error: 'cannot_remove_self' });
  }

  // Same-gym check. profiles_select_same_gym (0020) plus service-role
  // bypassing RLS, so this read sees the row regardless of which gym it
  // belongs to. If gym_id mismatches, the target is in another tenant
  // and we refuse outright.
  const { data: targetProfile, error: targetErr } = await admin
    .from('profiles')
    .select('id, gym_id, role')
    .eq('id', profileId)
    .maybeSingle();
  if (targetErr) {
    return jsonResponse(500, { error: 'target_lookup_failed', message: targetErr.message });
  }
  if (!targetProfile) {
    return jsonResponse(404, { error: 'not_found' });
  }
  if (targetProfile.gym_id !== callerGymId) {
    return jsonResponse(403, { error: 'wrong_gym' });
  }

  // Delete the auth.users row. The FK cascade nukes the profile row in
  // the same transaction, and the last-owner trigger (0018) fires
  // during that cascade. If the trigger raises, deleteUser's whole
  // transaction rolls back -- we surface the trigger message as
  // 'last_owner'.
  const { error: delErr } = await admin.auth.admin.deleteUser(profileId);
  if (delErr) {
    const msg = (delErr.message ?? '').toLowerCase();
    if (msg.includes('last owner')) {
      return jsonResponse(409, {
        error: 'last_owner',
        message:
          'This gym needs at least one owner. Promote another teammate to owner first.',
      });
    }
    return jsonResponse(500, { error: 'delete_failed', message: delErr.message });
  }

  return jsonResponse(200, { ok: true, removedId: profileId });
});
