#!/usr/bin/env bash
# scripts/test-daily-summary.sh
# Step 10.1.d: local-invocation e2e for the send-daily-summary Edge Function
# + 0014 pg_cron schedule. Sibling of scripts/test-cron.sh -- same Docker /
# Deno-container harness so we do not depend on host-side Supabase CLI or
# psql. Idempotent: runs cleanly back-to-back.
#
# What it does, in order:
#   1. Confirms migrations 0012 + 0013 + 0014 are applied and the cron is
#      scheduled under jobname 'send-daily-summary'.
#   2. Boots a standalone Deno container that serves
#      supabase/functions/send-daily-summary/index.ts on the supabase docker
#      network (host alias `send-daily-summary-test`). Replaces
#      `supabase functions serve` for environments without the Supabase CLI.
#   3. Truncates message_log + seeds two synthetic gyms (Sum65-A / Sum65-B),
#      both with REAL owner_phone numbers (overriding the 0012 placeholder).
#      Gym A gets one member joined TODAY (-> hasActivity=true).
#      Gym B gets one member joined 14 days ago (-> hasActivity=false).
#   4. Direct POST: asserts the report shows sent>=1 and gym A landed a
#      message_log row with status='sent', type='daily_summary', sent_on=TODAY.
#   5. Idempotency replay: asserts gym A is now reported under
#      skippedAlreadySent and a 'skipped/already_sent' message_log row was
#      written (the 0013 partial dedupe index serves the probe).
#   6. ?date= backfill override: a date with NO activity in the DB must
#      report sent=0 + skippedNoActivity bumps to cover gym A on that date.
#   7. Cron-path: runs net.http_post under the same shape the 0014 cron body
#      uses; asserts the captured net._http_response is 2xx.
#   8. Tenant isolation: as Owner A / Owner B / anon, asserts each only sees
#      their own message_log rows for the daily_summary type.
#   9. Cleans up (tears down Deno container; deletes the seeded gyms which
#      cascade to members + message_log; deletes the synthetic auth users).
#
# Re-run after every `supabase db reset` -- the script re-runs
# scripts/setup-cron.sh with SEND_DAILY_SUMMARY_URL to re-populate the GUC.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_member-mitra}"
EDGE_RUNTIME_CONTAINER="${SUPABASE_EDGE_RUNTIME_CONTAINER:-supabase_edge_runtime_member-mitra}"
DENO_CONTAINER="${TEST_SUMMARY_DENO_CONTAINER:-send-daily-summary-test}"
DENO_IMAGE="${TEST_SUMMARY_DENO_IMAGE:-denoland/deno:2.1.4}"
SUPABASE_NETWORK="${SUPABASE_NETWORK:-supabase_network_member-mitra}"
HOST_PORT="${TEST_SUMMARY_HOST_PORT:-9998}"
# Today in IST as YYYY-MM-DD -- mirrors istTodayYMD() in the function.
TODAY="$(TZ=Asia/Kolkata date +%F)"
# An "ancient" day with no activity, used to exercise the ?date= override.
PAST_DATE="$(TZ=Asia/Kolkata date -v-90d +%F 2>/dev/null \
            || TZ=Asia/Kolkata date -d '-90 days' +%F)"
# Joined-on dates for the two seed members.
JOIN_A="$TODAY"
JOIN_B="$(TZ=Asia/Kolkata date -v-14d +%F 2>/dev/null \
         || TZ=Asia/Kolkata date -d '-14 days' +%F)"
RUN_ID="$(date +%s)"

# --- helpers -----------------------------------------------------------------
psql_pg() {
  # Service-role queries (bypasses RLS). Used for ground-truth assertions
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
  # auth.users -> profiles cascades, then dropping the gym cascades to
  # members + message_log. Same ordering rationale as test-cron.sh.
  psql_pg >/dev/null <<'SQL' || true
delete from auth.users   where email like 'sum65-%@e2e.test';
delete from public.gyms  where name  like 'Sum65-%';
SQL
}

cleanup_run_id() {
  echo ">> cleaning up RUN_ID=$RUN_ID"
  docker rm -f "$DENO_CONTAINER" >/dev/null 2>&1 || true
  cleanup_test_fixtures
}
trap cleanup_run_id EXIT

# --- preflight --------------------------------------------------------------
ensure_container_running "$DB_CONTAINER"
ensure_container_running "$EDGE_RUNTIME_CONTAINER"
cleanup_test_fixtures

echo ">> migrations applied + cron job present?"
psql_pg -At -F'|' >/tmp/test-summary-pre.txt <<'SQL'
select coalesce(string_agg(version, ',' order by version), '')
  from supabase_migrations.schema_migrations
 where version in ('0012','0013','0014');
select coalesce(jobname, '') from cron.job where jobname = 'send-daily-summary';
SQL
MIG_VERSIONS="$(sed -n '1p' /tmp/test-summary-pre.txt)"
JOB_NAME="$(sed -n '2p' /tmp/test-summary-pre.txt)"
if [[ "$MIG_VERSIONS" != "0012,0013,0014" ]]; then
  echo "FAIL: expected migrations 0012,0013,0014; got '$MIG_VERSIONS'" >&2; exit 1
fi
if [[ "$JOB_NAME" != "send-daily-summary" ]]; then
  echo "FAIL: cron job 'send-daily-summary' not registered; got '$JOB_NAME'" >&2; exit 1
fi
echo "   PASS: 0012 + 0013 + 0014 + cron job"

# --- ensure GUC --------------------------------------------------------------
echo ">> ensuring app.settings.send_daily_summary_url GUC is set"
SRK="$(docker exec "$EDGE_RUNTIME_CONTAINER" printenv SUPABASE_SERVICE_ROLE_KEY)"
if [[ -z "$SRK" ]]; then
  echo "FAIL: edge runtime container has no SUPABASE_SERVICE_ROLE_KEY" >&2; exit 1
fi
SEND_DAILY_SUMMARY_URL="http://${DENO_CONTAINER}:8000/" \
SERVICE_ROLE_KEY="$SRK" \
SUPABASE_DB_CONTAINER="$DB_CONTAINER" \
bash "$ROOT/scripts/setup-cron.sh" >/dev/null

# --- boot the Deno-served function -------------------------------------------
echo ">> booting Deno container '$DENO_CONTAINER' on network '$SUPABASE_NETWORK'"
docker rm -f "$DENO_CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$DENO_CONTAINER" \
  --network "$SUPABASE_NETWORK" \
  --network-alias "$DENO_CONTAINER" \
  -p "$HOST_PORT":8000 \
  -v "$ROOT":/app:ro \
  -w /app \
  -e SUPABASE_URL=http://kong:8000 \
  -e SUPABASE_SERVICE_ROLE_KEY="$SRK" \
  -e MESSAGING_DRIVER=stub \
  "$DENO_IMAGE" \
  run --allow-net --allow-env --allow-read --allow-sys --allow-import --no-lock \
      supabase/functions/send-daily-summary/index.ts >/dev/null

# Cold-cache fetches the @supabase/supabase-js bundle from esm.sh. Poll until
# the function answers; first boot can take ~10s on a cold machine.
for i in $(seq 1 40); do
  if curl -s -o /dev/null -w '%{http_code}\n' --max-time 2 \
       -X POST "http://127.0.0.1:$HOST_PORT/" \
       -H "Authorization: Bearer $SRK" \
       -d '{}' 2>/dev/null | grep -qE '^(200|400|500)$'; then
    # Any HTTP response (even an error) means the server is live. We assert
    # 200 on the real seeded run below.
    break
  fi
  sleep 1
  if [[ "$i" == "40" ]]; then
    echo "FAIL: Deno container did not become ready in 40s. Logs:" >&2
    docker logs --tail 30 "$DENO_CONTAINER" >&2 || true
    exit 1
  fi
done
echo "   PASS: function is serving on http://127.0.0.1:$HOST_PORT/"

# --- seed test data -----------------------------------------------------------
echo ">> seeding gym A (joined today) + gym B (joined 14d ago); RUN_ID=$RUN_ID"
psql_pg -v rid="$RUN_ID" <<'SQL' >/dev/null
truncate public.message_log restart identity cascade;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000',
   gen_random_uuid(), 'authenticated', 'authenticated',
   'sum65-a-' || :'rid' || '@e2e.test',
   ('{"gym_name":"Sum65-A-' || :'rid' || '","full_name":"Owner A"}')::jsonb,
   now(), now()),
  ('00000000-0000-0000-0000-000000000000',
   gen_random_uuid(), 'authenticated', 'authenticated',
   'sum65-b-' || :'rid' || '@e2e.test',
   ('{"gym_name":"Sum65-B-' || :'rid' || '","full_name":"Owner B"}')::jsonb,
   now(), now());
SQL

read GYM_A OWNER_A < <(psql_pg -At -F' ' -v rid="$RUN_ID" <<'SQL'
select g.id, p.id
  from public.gyms g
  join public.profiles p on p.gym_id = g.id
 where g.name = 'Sum65-A-' || :'rid';
SQL
)
read GYM_B OWNER_B < <(psql_pg -At -F' ' -v rid="$RUN_ID" <<'SQL'
select g.id, p.id
  from public.gyms g
  join public.profiles p on p.gym_id = g.id
 where g.name = 'Sum65-B-' || :'rid';
SQL
)

# Overwrite the 0012 placeholder ('+910000000000') with a real E.164 number
# for both gyms. Without this, resolveOwnerRecipient maps the placeholder
# to null and both gyms end up in skippedNoRecipient -- the "sent" path is
# never exercised. The phone digits are unique-per-run so test artefacts
# from prior runs do not collide.
psql_pg -v gymA="$GYM_A" -v gymB="$GYM_B" \
        -v joinA="$JOIN_A" -v joinB="$JOIN_B" -v rid="$RUN_ID" <<'SQL' >/dev/null
update public.gyms set owner_phone = '+919900099001' where id = :'gymA'::uuid;
update public.gyms set owner_phone = '+919900099002' where id = :'gymB'::uuid;

insert into public.members (gym_id, name, phone, status, joined_on, current_expiry_date)
values
  (:'gymA'::uuid, 'Sum65 A1 joined-today ' || :'rid',
   '+919900088001', 'active', :'joinA'::date, :'joinA'::date + 30),
  (:'gymB'::uuid, 'Sum65 B1 joined-14d-ago ' || :'rid',
   '+919900088002', 'active', :'joinB'::date, :'joinB'::date + 30);
SQL

# --- direct POST: gym A sends, gym B skips no_activity ----------------------
echo ">> direct POST (expect sent>=1 incl. gym A; gym B in skippedNoActivity)"
R1="$(curl -sS -X POST "http://127.0.0.1:$HOST_PORT/" \
        -H "Authorization: Bearer $SRK" \
        -H "Content-Type: application/json" \
        -d '{}' --max-time 30)"
echo "   response: $R1"
SENT1="$(echo "$R1" | grep -oE '"sent":[0-9]+' | head -1 | cut -d: -f2)"
TOTAL1="$(echo "$R1" | grep -oE '"totalGyms":[0-9]+' | head -1 | cut -d: -f2)"
if [[ -z "$SENT1" || -z "$TOTAL1" ]]; then
  echo "FAIL: response missing sent/totalGyms fields" >&2; exit 1
fi
if (( SENT1 < 1 )); then
  echo "FAIL: expected sent>=1; got sent=$SENT1" >&2; exit 1
fi
if (( TOTAL1 < 2 )); then
  echo "FAIL: expected totalGyms>=2 (gym A + gym B); got totalGyms=$TOTAL1" >&2; exit 1
fi

# Ground-truth: gym A must have a status='sent' message_log row for TODAY.
A_SENT="$(psql_pg -At -v gymA="$GYM_A" -v today="$TODAY" <<'SQL'
select count(*) from public.message_log
 where gym_id = :'gymA'::uuid
   and type = 'daily_summary'
   and status = 'sent'
   and sent_on = :'today'::date;
SQL
)"
if [[ "$A_SENT" != "1" ]]; then
  echo "FAIL: expected one sent message_log row for gym A on $TODAY; got $A_SENT" >&2; exit 1
fi
# Gym B should NOT have a sent row (no activity today).
B_SENT="$(psql_pg -At -v gymB="$GYM_B" -v today="$TODAY" <<'SQL'
select count(*) from public.message_log
 where gym_id = :'gymB'::uuid
   and type = 'daily_summary'
   and status = 'sent'
   and sent_on = :'today'::date;
SQL
)"
if [[ "$B_SENT" != "0" ]]; then
  echo "FAIL: gym B should not have a sent daily_summary row on $TODAY; got $B_SENT" >&2; exit 1
fi
echo "   PASS: direct invocation (gym A sent, gym B skipped no_activity)"

# --- idempotency: gym A now lands in skippedAlreadySent ---------------------
echo ">> idempotency replay (expect gym A in skippedAlreadySent, sent decreases)"
R2="$(curl -sS -X POST "http://127.0.0.1:$HOST_PORT/" \
        -H "Authorization: Bearer $SRK" \
        -H "Content-Type: application/json" \
        -d '{}' --max-time 30)"
echo "   response: $R2"
SKIPPED_ALREADY2="$(echo "$R2" | grep -oE '"skippedAlreadySent":[0-9]+' | head -1 | cut -d: -f2)"
if [[ -z "$SKIPPED_ALREADY2" ]] || (( SKIPPED_ALREADY2 < 1 )); then
  echo "FAIL: expected skippedAlreadySent>=1 on replay; got '$SKIPPED_ALREADY2'" >&2; exit 1
fi
# Ground-truth: gym A now has a 'skipped'/'already_sent' message_log row.
A_REPLAY_SKIP="$(psql_pg -At -v gymA="$GYM_A" -v today="$TODAY" <<'SQL'
select count(*) from public.message_log
 where gym_id = :'gymA'::uuid
   and type = 'daily_summary'
   and status = 'skipped'
   and error = 'already_sent'
   and sent_on = :'today'::date;
SQL
)"
if [[ "$A_REPLAY_SKIP" != "1" ]]; then
  echo "FAIL: expected one skipped/already_sent row for gym A; got $A_REPLAY_SKIP" >&2; exit 1
fi
echo "   PASS: idempotency"

# --- ?date= backfill override ------------------------------------------------
echo ">> ?date=$PAST_DATE backfill override (expect sent=0; no activity in past)"
R3="$(curl -sS -X POST "http://127.0.0.1:$HOST_PORT/?date=$PAST_DATE" \
        -H "Authorization: Bearer $SRK" \
        -H "Content-Type: application/json" \
        -d '{}' --max-time 30)"
echo "   response: $R3"
SENT3="$(echo "$R3" | grep -oE '"sent":[0-9]+' | head -1 | cut -d: -f2)"
if [[ "$SENT3" != "0" ]]; then
  echo "FAIL: expected sent=0 for past date $PAST_DATE; got sent=$SENT3" >&2; exit 1
fi
# Invalid-date rejection: the function must return 400 for a malformed date.
RBAD_CODE="$(curl -s -o /dev/null -w '%{http_code}' \
        -X POST "http://127.0.0.1:$HOST_PORT/?date=2026-13-40" \
        -H "Authorization: Bearer $SRK" \
        -H "Content-Type: application/json" \
        -d '{}' --max-time 10)"
if [[ "$RBAD_CODE" != "400" ]]; then
  echo "FAIL: expected 400 for ?date=2026-13-40; got $RBAD_CODE" >&2; exit 1
fi
echo "   PASS: ?date= backfill override + invalid-date rejection"

# --- cron-path: net.http_post -----------------------------------------------
echo ">> cron-path via net.http_post (expect captured response status 2xx)"
REQ_ID_BEFORE="$(psql_pg -At <<'SQL'
select coalesce(max(id), 0) from net._http_response;
SQL
)"
psql_pg >/dev/null <<'SQL'
select net.http_post(
  url := current_setting('app.settings.send_daily_summary_url', true),
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || coalesce(current_setting('app.settings.service_role_key', true), '')
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 55000
);
SQL

# pg_net delivers asynchronously -- poll the response table up to 15s.
STATUS_CODE=""
for i in $(seq 1 15); do
  STATUS_CODE="$(psql_pg -At -v before="$REQ_ID_BEFORE" <<'SQL' || true
select status_code::text from net._http_response
 where id > :'before'::bigint
 order by id desc limit 1;
SQL
)"
  [[ -n "$STATUS_CODE" ]] && break
  sleep 1
done
if [[ "$STATUS_CODE" != "200" ]]; then
  echo "FAIL: net.http_post did not return 200 within 15s; got '$STATUS_CODE'" >&2
  psql_pg -c "select * from net._http_response order by id desc limit 3;" >&2 || true
  exit 1
fi
echo "   PASS: net.http_post returned 200"

# --- tenant isolation -------------------------------------------------------
echo ">> tenant isolation (anon=0, A sees only A's rows, B sees only B's)"
# psql does NOT expand :'var' inside dollar-quoted ($$...$$) blocks, so we
# stash the values in session GUCs first and read them via current_setting()
# from the DO block.
psql_pg -v ownerA="$OWNER_A" -v ownerB="$OWNER_B" \
        -v gymA="$GYM_A"     -v gymB="$GYM_B" <<'SQL'
set test.owner_a = :'ownerA';
set test.owner_b = :'ownerB';
set test.gym_a   = :'gymA';
set test.gym_b   = :'gymB';
do $$
declare
  owner_a uuid := current_setting('test.owner_a')::uuid;
  owner_b uuid := current_setting('test.owner_b')::uuid;
  gym_a   uuid := current_setting('test.gym_a')::uuid;
  gym_b   uuid := current_setting('test.gym_b')::uuid;
  v_anon int;
  v_a_total int; v_a_leak int;
  v_b_total int; v_b_leak int;
begin
  perform set_config('role', 'anon', true);
  select count(*) into v_anon
    from public.message_log where type = 'daily_summary';
  perform set_config('role', 'postgres', true);
  if v_anon <> 0 then raise exception 'FAIL: anon sees % daily_summary rows', v_anon; end if;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
                    '{"sub":"' || owner_a || '","role":"authenticated"}', true);
  select count(*), count(*) filter (where gym_id = gym_b)
    into v_a_total, v_a_leak
    from public.message_log where type = 'daily_summary';
  perform set_config('role', 'postgres', true);
  if v_a_leak <> 0 then
    raise exception 'FAIL: Owner A sees % daily_summary rows from gym B', v_a_leak;
  end if;
  if v_a_total = 0 then
    raise exception 'FAIL: Owner A sees zero daily_summary rows -- expected sent+skipped';
  end if;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
                    '{"sub":"' || owner_b || '","role":"authenticated"}', true);
  select count(*), count(*) filter (where gym_id = gym_a)
    into v_b_total, v_b_leak
    from public.message_log where type = 'daily_summary';
  perform set_config('role', 'postgres', true);
  if v_b_leak <> 0 then
    raise exception 'FAIL: Owner B sees % daily_summary rows from gym A', v_b_leak;
  end if;

  raise notice 'PASS: tenant isolation (A daily_summary=%, B daily_summary=%)',
    v_a_total, v_b_total;
end$$;
SQL

# --- console cleanliness -----------------------------------------------------
echo ">> console cleanliness (Deno stdout free of warn/error/unhandled)"
NOISE="$(docker logs "$DENO_CONTAINER" 2>&1 \
         | grep -iE 'unhandled|rejection|warn|error' \
         | grep -viE 'Implicitly using latest|Listening on' \
         || true)"
if [[ -n "$NOISE" ]]; then
  echo "FAIL: Deno logs contain warnings/errors:" >&2
  echo "$NOISE" >&2; exit 1
fi
echo "   PASS: clean stdout"

echo ""
echo ">> ALL CHECKS PASSED."
