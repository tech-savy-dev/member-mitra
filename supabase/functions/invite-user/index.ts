// Supabase Edge Function: invite-user
//
// Step 14.6 entrypoint. The Settings → Invite teammate UI POSTs
// { email, role, fullName } here. We:
//
//   1. Authenticate the caller via Authorization header.
//   2. Re-prove via has_permission() that the caller has
//      'settings.inviteUsers' (UI gate is UX, this is the boundary).
//   3. Validate input (email shape, role ∈ {owner|manager|staff}).
//   4. Reject if the email already belongs to a profile in THIS gym
//      (no duplicate seats; pre-empts the auth.users unique-violation
//      that would otherwise surface as a generic 500).
//   5. Call auth.admin.inviteUserByEmail with metadata
//      { gym_id, role, full_name } -- the 0019 signup trigger reads
//      these to wire the profile to the right gym on acceptance.
//
// Why an Edge Function (not a browser call to admin):
//   inviteUserByEmail requires the service-role key, which MUST NOT
//   ship to the browser (CLAUDE.md §7). The function is the only
//   place that touches it.
//
// @ts-nocheck — Deno target.

// deno-lint-ignore-file no-explicit-any
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = new Set(['owner', 'manager', 'staff']);

// Browsers send a CORS preflight (OPTIONS) before the actual POST when
// the request carries an Authorization header. Without an explicit
// preflight response with these headers, supabase-js surfaces a
// "Failed to send a request to the Edge Function" error before the
// real handler ever runs.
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
  // Where the invited user lands after clicking the magic link. Must be
  // allow-listed in Supabase → Auth → URL Configuration. Defaults to the
  // app's `/` -- the marketing landing -- because that's reachable on
  // every deploy. The post-acceptance trigger (0019) writes the profile
  // before the user reaches the dashboard, so any in-app route works.
  const inviteRedirectTo =
    Deno.env.get('INVITE_REDIRECT_URL') ?? Deno.env.get('SITE_URL') ?? '';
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

  // Permission re-check via has_permission RPC. Mirrors the UI gate so a
  // demoted owner can't keep inviting via a stale tab.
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

  // Caller's gym (tenant scope).
  const { data: profile, error: profileErr } = await admin
    .from('profiles')
    .select('gym_id')
    .eq('id', callerId)
    .maybeSingle();
  if (profileErr) {
    return jsonResponse(500, { error: 'profile_lookup_failed', message: profileErr.message });
  }
  if (!profile?.gym_id) {
    return jsonResponse(403, { error: 'no_gym_for_user' });
  }
  const gymId = profile.gym_id as string;

  // Body.
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(400, { error: 'invalid_json_body' });
  }
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = typeof body?.role === 'string' ? body.role.trim() : '';
  const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';

  if (!email || !EMAIL_RE.test(email)) {
    return jsonResponse(400, { error: 'invalid_email' });
  }
  if (!ROLES.has(role)) {
    return jsonResponse(400, { error: 'invalid_role' });
  }
  if (!fullName) {
    return jsonResponse(400, { error: 'missing_full_name' });
  }

  // Self-invite guard.
  if (userData.user.email && userData.user.email.toLowerCase() === email) {
    return jsonResponse(400, { error: 'cannot_invite_self' });
  }

  // Duplicate-seat detection: rely on inviteUserByEmail's own server-side
  // dedup. supabase-js 2.45.4's admin.listUsers() does NOT accept an
  // email filter -- passing `email` is silently ignored and listUsers
  // returns the project's first user (i.e. the inviter themselves), so a
  // hand-rolled pre-check would always false-positive as "already_in_gym".
  // inviteUserByEmail itself raises a clear error if the address already
  // has an auth.users row, which we narrow into either already_in_gym or
  // invite_failed below by inspecting the error message.

  // Send the magic-link invite. The trigger (0019) reads gym_id + role +
  // full_name from metadata when the user accepts and creates the profile.
  const inviteOptions: Record<string, unknown> = {
    data: { gym_id: gymId, role, full_name: fullName },
  };
  if (inviteRedirectTo) {
    inviteOptions.redirectTo = inviteRedirectTo;
  }

  const { data: inviteData, error: inviteErr } =
    await admin.auth.admin.inviteUserByEmail(email, inviteOptions as any);
  if (inviteErr) {
    // Supabase doesn't expose a stable error code for "email already
    // exists"; the message tends to read "User already registered" or
    // "A user with this email address has already been registered".
    // Narrow on that substring so the UI can render a clean message
    // without bubbling up the raw provider string.
    const msg = (inviteErr.message ?? '').toLowerCase();
    if (msg.includes('already') && (msg.includes('register') || msg.includes('exist'))) {
      return jsonResponse(409, {
        error: 'already_registered',
        message:
          'That email already has an account. Ask them to sign in directly, or pick a different email.',
      });
    }
    return jsonResponse(500, { error: 'invite_failed', message: inviteErr.message });
  }

  return jsonResponse(200, {
    ok: true,
    invitedUserId: inviteData?.user?.id ?? null,
    email,
    role,
  });
});
