#!/usr/bin/env bash
# scripts/test-cron.sh
# Step 6.4: local-invocation e2e for the send-reminders Edge Function +
# pg_cron schedule. Walks the verification plan documented in HANDOVER.md
# "Step 6.4" and asserts on each step. Idempotent: runs cleanly back-to-back.
#
# What it does, in order:
#   1. Confirms migrations 0007 + 0008 are applied and the cron is scheduled.
#   2. Boots a standalone Deno container that serves
#      supabase/functions/send-reminders/index.ts on the supabase docker
#      network (host alias `edge-test`). This replaces `supabase functions
#      serve` for environments without the Supabase CLI installed.
#   3. Truncates message_log + seeds two synthetic gyms (A/B), three members
#      (A1 active, A2 paused, B1 active), all expiring in 3 days.
#   4. Direct POST: asserts {sent==seed-active-count}.
#   5. Idempotency replay: asserts {sent:0, skipped==seed-active-count}.
#   6. Cron-path: runs net.http_post under the same shape the pg_cron body
#      uses; asserts the captured response in net._http_response is 2xx.
#   7. Tenant isolation: as Owner A / Owner B / anon, asserts each only sees
#      their own message_log rows.
#   8. Cleans up (tears down Deno container; deletes the seeded gyms which
#      cascade to members + message_log; deletes the synthetic auth users).
#
# Re-run after every `supabase db reset` -- the script also re-runs
# scripts/setup-cron.sh to re-populate the GUCs.
#
# Why a standalone Deno container instead of `supabase functions serve`:
#   The point of this script is unattended verification that doesn't depend
#   on host-side Supabase CLI or psql. Everything goes through `docker exec`
#   into supabase_db and a vanilla denoland/deno:2.x image. Same code path
#   as production for the function logic; only the boot harness differs.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_member-mitra}"
EDGE_RUNTIME_CONTAINER="${SUPABASE_EDGE_RUNTIME_CONTAINER:-supabase_edge_runtime_member-mitra}"
DENO_CONTAINER="${TEST_CRON_DENO_CONTAINER:-send-reminders-test}"
DENO_IMAGE="${TEST_CRON_DENO_IMAGE:-denoland/deno:2.1.4}"
SUPABASE_NETWORK="${SUPABASE_NETWORK:-supabase_network_member-mitra}"
HOST_PORT="${TEST_CRON_HOST_PORT:-9999}"
# Today in IST as YYYY-MM-DD -- mirrors istTodayYMD() in the function.
TODAY="$(TZ=Asia/Kolkata date +%F)"
EXPIRY="$(TZ=Asia/Kolkata date -v+3d +%F 2>/dev/null \
        || TZ=Asia/Kolkata date -d '+3 days' +%F)"
RUN_ID="$(date +%s)"

# --- helpers -----------------------------------------------------------------
psql_super() {
  # Runs SQL as supabase_admin (trust auth on local TCP loopback). Used for
  # ALTER DATABASE statements that the postgres role lacks privilege for.
  docker exec -i "$DB_CONTAINER" \
    psql -h 127.0.0.1 -U supabase_admin -d postgres \
         -v ON_ERROR_STOP=1 "$@"
}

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
  # Delete every fixture matching our test namespace.
  # Order matters: `profiles.gym_id` references `gyms(id)` WITHOUT cascade,
  # so deleting a gym while a profile still points at it raises a FK error.
  # auth.users → profiles cascades on delete, so killing the auth user
  # first wipes the profile, leaving the gym safe to drop. Then dropping
  # gyms cascades to members + message_log.
  psql_pg >/dev/null <<'SQL' || true
delete from auth.users   where email like 'cron64-%@e2e.test';
delete from public.gyms  where name  like 'Cron64-%';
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
# Sweep orphans from any prior aborted run (same Cron64-* namespace).
cleanup_test_fixtures

echo ">> migrations applied + cron job present?"
psql_pg -At -F'|' >/tmp/test-cron-pre.txt <<'SQL'
select coalesce(string_agg(version, ','), '') from supabase_migrations.schema_migrations where version in ('0007','0008');
select coalesce(jobname, '') from cron.job where jobname = 'send-reminders-hourly';
SQL
read MIG_VERSIONS <<<"$(sed -n '1p' /tmp/test-cron-pre.txt)"
read JOB_NAME     <<<"$(sed -n '2p' /tmp/test-cron-pre.txt)"
if [[ "$MIG_VERSIONS" != "0007,0008" ]]; then
  echo "FAIL: expected migrations 0007 and 0008; got '$MIG_VERSIONS'" >&2; exit 1
fi
if [[ "$JOB_NAME" != "send-reminders-hourly" ]]; then
  echo "FAIL: cron job 'send-reminders-hourly' not registered; got '$JOB_NAME'" >&2; exit 1
fi
echo "   PASS: 0007 + 0008 + cron job"

# --- ensure GUCs --------------------------------------------------------------
echo ">> ensuring GUCs are set (delegating to scripts/setup-cron.sh)"
SRK="$(docker exec "$EDGE_RUNTIME_CONTAINER" printenv SUPABASE_SERVICE_ROLE_KEY)"
if [[ -z "$SRK" ]]; then
  echo "FAIL: edge runtime container has no SUPABASE_SERVICE_ROLE_KEY" >&2; exit 1
fi
SEND_REMINDERS_URL="http://${DENO_CONTAINER}:8000/" \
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
      supabase/functions/send-reminders/index.ts >/dev/null

# Cold-cache fetches the @supabase/supabase-js bundle from esm.sh. Poll until
# the function answers; first boot can take ~10s on a cold machine.
for i in $(seq 1 40); do
  if curl -s -o /dev/null -w '%{http_code}\n' --max-time 2 \
       -X POST "http://127.0.0.1:$HOST_PORT/" \
       -H "Authorization: Bearer $SRK" \
       -d '{}' 2>/dev/null | grep -q '^200$'; then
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
echo ">> seeding gym A + gym B (RUN_ID=$RUN_ID, expiry=$EXPIRY)"
psql_pg -v rid="$RUN_ID" -v expiry="$EXPIRY" <<'SQL' >/dev/null
truncate public.message_log restart identity cascade;

insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000',
   gen_random_uuid(), 'authenticated', 'authenticated',
   'cron64-a-' || :'rid' || '@e2e.test',
   ('{"gym_name":"Cron64-A-' || :'rid' || '","full_name":"Owner A"}')::jsonb,
   now(), now()),
  ('00000000-0000-0000-0000-000000000000',
   gen_random_uuid(), 'authenticated', 'authenticated',
   'cron64-b-' || :'rid' || '@e2e.test',
   ('{"gym_name":"Cron64-B-' || :'rid' || '","full_name":"Owner B"}')::jsonb,
   now(), now());
SQL

read GYM_A OWNER_A < <(psql_pg -At -F' ' -v rid="$RUN_ID" <<'SQL'
select g.id, p.id
  from public.gyms g
  join public.profiles p on p.gym_id = g.id
 where g.name = 'Cron64-A-' || :'rid';
SQL
)
read GYM_B OWNER_B < <(psql_pg -At -F' ' -v rid="$RUN_ID" <<'SQL'
select g.id, p.id
  from public.gyms g
  join public.profiles p on p.gym_id = g.id
 where g.name = 'Cron64-B-' || :'rid';
SQL
)

psql_pg -v rid="$RUN_ID" -v expiry="$EXPIRY" \
        -v gymA="$GYM_A" -v gymB="$GYM_B" <<'SQL' >/dev/null
insert into public.members (gym_id, name, phone, status, current_expiry_date)
values
  (:'gymA'::uuid, 'Cron64 A1 active ' || :'rid', '+919900000001', 'active', :'expiry'::date),
  (:'gymA'::uuid, 'Cron64 A2 paused ' || :'rid', '+919900000002', 'paused', :'expiry'::date),
  (:'gymB'::uuid, 'Cron64 B1 active ' || :'rid', '+919900000003', 'active', :'expiry'::date);
SQL

# Eligible-set size: depends on whether the DB has any pre-existing eligible
# rows. Computed dynamically so the script works against a clean DB or one
# with leftover test data.
EXPECTED_TOTAL="$(psql_pg -At -v today="$TODAY" <<'SQL'
select count(*) from public.members
 where status <> 'paused'
   and current_expiry_date between :'today'::date and (:'today'::date + 7);
SQL
)"
echo "   eligible-set size = $EXPECTED_TOTAL (A1 + B1 + any pre-existing)"

# --- direct curl: sent == eligible ------------------------------------------
echo ">> direct POST (expect total=$EXPECTED_TOTAL, sent=$EXPECTED_TOTAL, skipped=0)"
R1="$(curl -sS -X POST "http://127.0.0.1:$HOST_PORT/" \
        -H "Authorization: Bearer $SRK" \
        -H "Content-Type: application/json" \
        -d '{}' --max-time 30)"
echo "   response: $R1"
SENT1="$(echo "$R1" | grep -oE '"sent":[0-9]+' | head -1 | cut -d: -f2)"
TOTAL1="$(echo "$R1" | grep -oE '"total":[0-9]+' | head -1 | cut -d: -f2)"
if [[ "$SENT1" != "$EXPECTED_TOTAL" || "$TOTAL1" != "$EXPECTED_TOTAL" ]]; then
  echo "FAIL: expected sent=$EXPECTED_TOTAL total=$EXPECTED_TOTAL; got sent=$SENT1 total=$TOTAL1" >&2; exit 1
fi
echo "   PASS: direct invocation"

# --- idempotency: sent=0, skipped == eligible -------------------------------
echo ">> idempotency replay (expect sent=0, skipped=$EXPECTED_TOTAL)"
R2="$(curl -sS -X POST "http://127.0.0.1:$HOST_PORT/" \
        -H "Authorization: Bearer $SRK" \
        -H "Content-Type: application/json" \
        -d '{}' --max-time 30)"
echo "   response: $R2"
SENT2="$(echo "$R2" | grep -oE '"sent":[0-9]+' | head -1 | cut -d: -f2)"
SKIPPED2="$(echo "$R2" | grep -oE '"skipped":[0-9]+' | head -1 | cut -d: -f2)"
if [[ "$SENT2" != "0" || "$SKIPPED2" != "$EXPECTED_TOTAL" ]]; then
  echo "FAIL: expected sent=0 skipped=$EXPECTED_TOTAL; got sent=$SENT2 skipped=$SKIPPED2" >&2; exit 1
fi
echo "   PASS: idempotency"

# --- cron-path: net.http_post -----------------------------------------------
echo ">> cron-path via net.http_post (expect captured response status 2xx)"
REQ_ID_BEFORE="$(psql_pg -At <<'SQL'
select coalesce(max(id), 0) from net._http_response;
SQL
)"
psql_pg >/dev/null <<'SQL'
select net.http_post(
  url := current_setting('app.settings.send_reminders_url', true),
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
  select count(*) into v_anon from public.message_log;
  perform set_config('role', 'postgres', true);
  if v_anon <> 0 then raise exception 'FAIL: anon sees % rows', v_anon; end if;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
                    '{"sub":"' || owner_a || '","role":"authenticated"}', true);
  select count(*), count(*) filter (where gym_id = gym_b)
    into v_a_total, v_a_leak from public.message_log;
  perform set_config('role', 'postgres', true);
  if v_a_leak <> 0 then
    raise exception 'FAIL: Owner A sees % rows from gym B', v_a_leak;
  end if;
  if v_a_total = 0 then
    raise exception 'FAIL: Owner A sees zero rows -- expected at least A1''s send';
  end if;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
                    '{"sub":"' || owner_b || '","role":"authenticated"}', true);
  select count(*), count(*) filter (where gym_id = gym_a)
    into v_b_total, v_b_leak from public.message_log;
  perform set_config('role', 'postgres', true);
  if v_b_leak <> 0 then
    raise exception 'FAIL: Owner B sees % rows from gym A', v_b_leak;
  end if;
  if v_b_total = 0 then
    raise exception 'FAIL: Owner B sees zero rows -- expected at least B1''s send';
  end if;

  raise notice 'PASS: tenant isolation (A total=%, B total=%)', v_a_total, v_b_total;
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
