#!/usr/bin/env bash
# scripts/test-payment-webhook.sh
# Step 8.1: local-invocation e2e for the razorpay-webhook Edge Function +
# the apply_payment_paid() SQL function from migration 0010.
#
# Fork of scripts/test-cron.sh -- same Deno-in-docker harness pattern, same
# RUN_ID-scoped seed namespace, same trap-based cleanup. Differences:
#
#   * No pg_cron piece. The webhook is event-driven; we only POST.
#   * Three positive assertions exercised end-to-end:
#       (1) signature-mismatch  -> 401 (invariant: NO DB write happens)
#       (2) happy-path payment_link.paid -> 200 + payments row flipped + member
#           current_expiry_date advanced by plan.duration_days
#       (3) idempotent replay   -> 200 + DB unchanged on the second hit
#       (4) ignored_event       -> 200 + DB unchanged
#       (5) payment_not_found   -> 404
#
# Walks the verification plan from HANDOVER.md "Sub-step 8.1". Idempotent:
# runs cleanly back-to-back. Re-run after every `supabase db reset`.
#
# Why a standalone Deno container vs `supabase functions serve`:
#   Same reason as scripts/test-cron.sh -- unattended verification that
#   doesn't depend on host-side Supabase CLI being installed.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_member-mitra}"
EDGE_RUNTIME_CONTAINER="${SUPABASE_EDGE_RUNTIME_CONTAINER:-supabase_edge_runtime_member-mitra}"
DENO_CONTAINER="${TEST_WEBHOOK_DENO_CONTAINER:-razorpay-webhook-test}"
DENO_IMAGE="${TEST_WEBHOOK_DENO_IMAGE:-denoland/deno:2.1.4}"
SUPABASE_NETWORK="${SUPABASE_NETWORK:-supabase_network_member-mitra}"
HOST_PORT="${TEST_WEBHOOK_HOST_PORT:-9998}"
WEBHOOK_SECRET="${TEST_WEBHOOK_SECRET:-test-webhook-secret-$(date +%s)}"

# Today in IST -- matches istTodayYMD() inside the orchestrator.
TODAY="$(TZ=Asia/Kolkata date +%F)"
# Member starts with a future expiry so the orchestrator extends from that
# date (not today); easier to assert on the post-state arithmetic.
EXISTING_EXPIRY="$(TZ=Asia/Kolkata date -v+10d +%F 2>/dev/null \
                  || TZ=Asia/Kolkata date -d '+10 days' +%F)"
DURATION_DAYS=30
# Expected new expiry = EXISTING_EXPIRY + DURATION_DAYS (BSD vs GNU date).
EXPECTED_NEW_EXPIRY="$(date -j -v+${DURATION_DAYS}d -f %F "$EXISTING_EXPIRY" +%F 2>/dev/null \
                     || date -d "$EXISTING_EXPIRY + ${DURATION_DAYS} days" +%F)"
RUN_ID="$(date +%s)"
LINK_ID="plink_test_${RUN_ID}"
PAYMENT_ID="pay_test_${RUN_ID}"

# --- helpers -----------------------------------------------------------------
psql_pg() {
  # Service-role queries (bypasses RLS). Use this for ground-truth assertions
  # and seed inserts.
  docker exec -i "$DB_CONTAINER" \
    psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

ensure_container_running() {
  local name="$1"
  if ! docker ps --format '{{.Names}}' | grep -qx "$name"; then
    echo "ERROR: container '$name' is not running. Start the Supabase stack first." >&2
    exit 2
  fi
}

cleanup_test_fixtures() {
  # Same FK cascade order as test-cron.sh: auth.users -> profile -> gym.
  # Dropping the gym cascades to members + payments.
  psql_pg >/dev/null <<'SQL' || true
delete from auth.users where email like 'webhook81-%@e2e.test';
delete from public.gyms where name like 'Webhook81-%';
SQL
}

cleanup_run() {
  echo ">> cleaning up RUN_ID=$RUN_ID"
  docker rm -f "$DENO_CONTAINER" >/dev/null 2>&1 || true
  cleanup_test_fixtures
}
trap cleanup_run EXIT

# hex_hmac_sha256 <secret> <message>
# Produces lowercase-hex HMAC-SHA256. Available on every modern macOS/Linux
# via openssl. Matches the verifyRazorpaySignature() output in the Edge
# Function byte-for-byte.
hex_hmac_sha256() {
  local secret="$1" message="$2"
  printf '%s' "$message" \
    | openssl dgst -sha256 -hmac "$secret" -binary \
    | xxd -p -c 1000 \
    | tr -d '\n'
}

# --- preflight --------------------------------------------------------------
ensure_container_running "$DB_CONTAINER"
ensure_container_running "$EDGE_RUNTIME_CONTAINER"
cleanup_test_fixtures

echo ">> migration 0010 applied?"
MIG_VERSIONS="$(psql_pg -At <<'SQL'
select coalesce(string_agg(version, ','), '') from supabase_migrations.schema_migrations
 where version in ('0009','0010');
SQL
)"
if [[ "$MIG_VERSIONS" != "0009,0010" ]]; then
  echo "FAIL: expected migrations 0009 and 0010; got '$MIG_VERSIONS'" >&2; exit 1
fi
echo "   PASS: 0009 + 0010 applied"

echo ">> apply_payment_paid() function present?"
FN_OWNER="$(psql_pg -At <<'SQL'
select pg_get_userbyid(proowner)
  from pg_proc
  join pg_namespace n on n.oid = pronamespace
 where proname = 'apply_payment_paid' and n.nspname = 'public';
SQL
)"
if [[ -z "$FN_OWNER" ]]; then
  echo "FAIL: public.apply_payment_paid not registered" >&2; exit 1
fi
echo "   PASS: function exists (owner=$FN_OWNER)"

# --- boot the Deno-served webhook function ----------------------------------
echo ">> booting Deno container '$DENO_CONTAINER' on network '$SUPABASE_NETWORK'"
docker rm -f "$DENO_CONTAINER" >/dev/null 2>&1 || true
SRK="$(docker exec "$EDGE_RUNTIME_CONTAINER" printenv SUPABASE_SERVICE_ROLE_KEY)"
if [[ -z "$SRK" ]]; then
  echo "FAIL: edge runtime container has no SUPABASE_SERVICE_ROLE_KEY" >&2; exit 1
fi
docker run -d --name "$DENO_CONTAINER" \
  --network "$SUPABASE_NETWORK" \
  --network-alias "$DENO_CONTAINER" \
  -p "$HOST_PORT":8000 \
  -v "$ROOT":/app:ro \
  -w /app \
  -e SUPABASE_URL=http://kong:8000 \
  -e SUPABASE_SERVICE_ROLE_KEY="$SRK" \
  -e RAZORPAY_WEBHOOK_SECRET="$WEBHOOK_SECRET" \
  "$DENO_IMAGE" \
  run --allow-net --allow-env --allow-read --allow-sys --allow-import --no-lock \
      supabase/functions/razorpay-webhook/index.ts >/dev/null

# Cold-cache fetches the @supabase/supabase-js bundle from esm.sh. Poll until
# the function answers. The container returns 401 for our bare GET probe
# (method_not_allowed) but that proves it's serving.
for i in $(seq 1 40); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 \
           -X POST "http://127.0.0.1:$HOST_PORT/" \
           -H 'Content-Type: application/json' -d '{}' 2>/dev/null || true)"
  # Any HTTP response means the server is up; 401 (missing_signature) is the
  # expected reply to an empty POST with no x-razorpay-signature header.
  if [[ -n "$CODE" && "$CODE" =~ ^(200|400|401|404|405|422|500)$ ]]; then
    break
  fi
  sleep 1
  if [[ "$i" == "40" ]]; then
    echo "FAIL: Deno container did not become ready in 40s. Logs:" >&2
    docker logs --tail 30 "$DENO_CONTAINER" >&2 || true
    exit 1
  fi
done
echo "   PASS: function serving on http://127.0.0.1:$HOST_PORT/"

# --- seed: one gym, one member (future expiry), one plan, one pending row ----
echo ">> seeding gym + member + plan + pending payment (RUN_ID=$RUN_ID, expiry=$EXISTING_EXPIRY)"
psql_pg -v rid="$RUN_ID" >/dev/null <<'SQL'
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000',
   gen_random_uuid(), 'authenticated', 'authenticated',
   'webhook81-' || :'rid' || '@e2e.test',
   ('{"gym_name":"Webhook81-' || :'rid' || '","full_name":"Owner W"}')::jsonb,
   now(), now());
SQL

read GYM_ID <<<"$(psql_pg -At -v rid="$RUN_ID" <<'SQL'
select id from public.gyms where name = 'Webhook81-' || :'rid';
SQL
)"

read PLAN_DB_ID <<<"$(psql_pg -At -v gym="$GYM_ID" -v dur="$DURATION_DAYS" <<'SQL'
insert into public.plans (gym_id, name, duration_days, price)
values (:'gym'::uuid, 'Monthly', :'dur'::int, 1500)
returning id;
SQL
)"

read MEMBER_DB_ID <<<"$(psql_pg -At -v gym="$GYM_ID" -v plan="$PLAN_DB_ID" \
                                -v exp="$EXISTING_EXPIRY" -v rid="$RUN_ID" <<'SQL'
insert into public.members (gym_id, name, phone, status, current_expiry_date, plan_id)
values (:'gym'::uuid, 'Webhook81 Member ' || :'rid', '+919900000099', 'active',
        :'exp'::date, :'plan'::uuid)
returning id;
SQL
)"

# Pending payment row that the webhook will flip. reference_id stays NULL --
# the orchestrator-from-7.3 set it on the real flow but we don't need it here
# to exercise the webhook.
read PAYMENT_DB_ID <<<"$(psql_pg -At -v gym="$GYM_ID" -v mem="$MEMBER_DB_ID" \
                                -v plan="$PLAN_DB_ID" -v link="$LINK_ID" <<'SQL'
insert into public.payments
  (gym_id, member_id, plan_id, amount_paise, currency, status, method, provider,
   provider_link_id, short_url)
values
  (:'gym'::uuid, :'mem'::uuid, :'plan'::uuid, 150000, 'INR', 'pending', 'razorpay',
   'razorpay', :'link', 'https://rzp.io/i/test')
returning id;
SQL
)"

echo "   seeded gym=$GYM_ID member=$MEMBER_DB_ID payment=$PAYMENT_DB_ID link=$LINK_ID"

# --- helper: build event body + signed POST ----------------------------------
build_event_body() {
  local event_name="$1" link_id="$2" pay_id="$3"
  cat <<JSON
{"event":"$event_name","payload":{"payment_link":{"entity":{"id":"$link_id","status":"paid"}},"payment":{"entity":{"id":"$pay_id","amount":150000}}},"created_at":$(date +%s)}
JSON
}

signed_post() {
  local body="$1" sig
  sig="$(hex_hmac_sha256 "$WEBHOOK_SECRET" "$body")"
  curl -sS -X POST "http://127.0.0.1:$HOST_PORT/" \
       -H 'Content-Type: application/json' \
       -H "x-razorpay-signature: $sig" \
       --data-binary "$body" --max-time 15 \
       -o /tmp/webhook-resp.json \
       -w '%{http_code}'
}

unsigned_post() {
  local body="$1"
  curl -sS -X POST "http://127.0.0.1:$HOST_PORT/" \
       -H 'Content-Type: application/json' \
       -H 'x-razorpay-signature: deadbeef' \
       --data-binary "$body" --max-time 15 \
       -o /tmp/webhook-resp.json \
       -w '%{http_code}'
}

assert_payment_status() {
  local expected="$1"
  local actual
  actual="$(psql_pg -At -v p="$PAYMENT_DB_ID" <<'SQL'
select status from public.payments where id = :'p'::uuid;
SQL
)"
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: payments.status: expected '$expected', got '$actual'" >&2; exit 1
  fi
}

assert_member_expiry() {
  local expected="$1"
  local actual
  actual="$(psql_pg -At -v m="$MEMBER_DB_ID" <<'SQL'
select to_char(current_expiry_date, 'YYYY-MM-DD') from public.members where id = :'m'::uuid;
SQL
)"
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: members.current_expiry_date: expected '$expected', got '$actual'" >&2; exit 1
  fi
}

# --- (1) signature mismatch --------------------------------------------------
echo ">> (1) bad signature: expect 401 + DB unchanged"
BODY="$(build_event_body 'payment_link.paid' "$LINK_ID" "$PAYMENT_ID")"
CODE="$(unsigned_post "$BODY")"
if [[ "$CODE" != "401" ]]; then
  echo "FAIL: expected 401 for bad signature, got $CODE; body: $(cat /tmp/webhook-resp.json)" >&2; exit 1
fi
assert_payment_status 'pending'
assert_member_expiry "$EXISTING_EXPIRY"
echo "   PASS: 401 + DB untouched"

# --- (2) happy path ----------------------------------------------------------
echo ">> (2) signed payment_link.paid: expect 200 + payments.status=paid + member expiry advanced"
CODE="$(signed_post "$BODY")"
if [[ "$CODE" != "200" ]]; then
  echo "FAIL: expected 200 for signed paid event, got $CODE; body: $(cat /tmp/webhook-resp.json)" >&2; exit 1
fi
RESP_BODY="$(cat /tmp/webhook-resp.json)"
echo "   response: $RESP_BODY"
echo "$RESP_BODY" | grep -q '"code":"applied"' || { echo "FAIL: response code != applied" >&2; exit 1; }
echo "$RESP_BODY" | grep -q "\"newExpiryDate\":\"$EXPECTED_NEW_EXPIRY\"" \
  || { echo "FAIL: response newExpiryDate != $EXPECTED_NEW_EXPIRY" >&2; exit 1; }
assert_payment_status 'paid'
assert_member_expiry "$EXPECTED_NEW_EXPIRY"
PAID_ON="$(psql_pg -At -v p="$PAYMENT_DB_ID" <<'SQL'
select to_char(paid_on, 'YYYY-MM-DD') from public.payments where id = :'p'::uuid;
SQL
)"
if [[ "$PAID_ON" != "$TODAY" ]]; then
  echo "FAIL: payments.paid_on: expected '$TODAY', got '$PAID_ON'" >&2; exit 1
fi
PROVIDER_PAY_ID="$(psql_pg -At -v p="$PAYMENT_DB_ID" <<'SQL'
select provider_payment_id from public.payments where id = :'p'::uuid;
SQL
)"
if [[ "$PROVIDER_PAY_ID" != "$PAYMENT_ID" ]]; then
  echo "FAIL: payments.provider_payment_id: expected '$PAYMENT_ID', got '$PROVIDER_PAY_ID'" >&2; exit 1
fi
echo "   PASS: paid + extended"

# --- (3) idempotent replay ---------------------------------------------------
echo ">> (3) replay (same signed body): expect 200 + DB unchanged"
CODE="$(signed_post "$BODY")"
if [[ "$CODE" != "200" ]]; then
  echo "FAIL: expected 200 for idempotent replay, got $CODE; body: $(cat /tmp/webhook-resp.json)" >&2; exit 1
fi
cat /tmp/webhook-resp.json | grep -q '"code":"idempotent"' \
  || { echo "FAIL: response code != idempotent: $(cat /tmp/webhook-resp.json)" >&2; exit 1; }
assert_payment_status 'paid'
assert_member_expiry "$EXPECTED_NEW_EXPIRY"
echo "   PASS: idempotent no-op"

# --- (4) ignored_event -------------------------------------------------------
echo ">> (4) signed payment_link.expired: expect 200 + ignored_event + DB unchanged"
IGNORE_BODY="$(build_event_body 'payment_link.expired' "$LINK_ID" "$PAYMENT_ID")"
CODE="$(signed_post "$IGNORE_BODY")"
if [[ "$CODE" != "200" ]]; then
  echo "FAIL: expected 200 for ignored_event, got $CODE; body: $(cat /tmp/webhook-resp.json)" >&2; exit 1
fi
cat /tmp/webhook-resp.json | grep -q '"code":"ignored_event"' \
  || { echo "FAIL: response code != ignored_event: $(cat /tmp/webhook-resp.json)" >&2; exit 1; }
assert_payment_status 'paid'
assert_member_expiry "$EXPECTED_NEW_EXPIRY"
echo "   PASS: ignored_event"

# --- (5) payment_not_found ---------------------------------------------------
echo ">> (5) signed paid event with unknown link id: expect 404 + payment_not_found"
UNKNOWN_BODY="$(build_event_body 'payment_link.paid' "plink_unknown_${RUN_ID}" "${PAYMENT_ID}_x")"
CODE="$(signed_post "$UNKNOWN_BODY")"
if [[ "$CODE" != "404" ]]; then
  echo "FAIL: expected 404 for unknown link id, got $CODE; body: $(cat /tmp/webhook-resp.json)" >&2; exit 1
fi
cat /tmp/webhook-resp.json | grep -q '"error":"payment_not_found"' \
  || { echo "FAIL: error != payment_not_found: $(cat /tmp/webhook-resp.json)" >&2; exit 1; }
echo "   PASS: 404 payment_not_found"

# --- console cleanliness -----------------------------------------------------
echo ">> console cleanliness (Deno stdout: only the expected 'signature mismatch' lines from step 1)"
NOISE="$(docker logs "$DENO_CONTAINER" 2>&1 \
         | grep -iE 'unhandled|rejection|warn|error' \
         | grep -viE 'signature mismatch|Implicitly using latest|Listening on' \
         || true)"
if [[ -n "$NOISE" ]]; then
  echo "FAIL: Deno logs contain unexpected warnings/errors:" >&2
  echo "$NOISE" >&2; exit 1
fi
echo "   PASS: clean stdout"

echo ""
echo ">> ALL CHECKS PASSED."
