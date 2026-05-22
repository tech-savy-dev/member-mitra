#!/usr/bin/env bash
# setup-cron.sh
# Bootstrap the Postgres GUCs that the pg_cron migrations read at job
# runtime. RUN ONCE per Postgres database -- re-run after every
# `supabase db reset`, since database-level GUCs get dropped with the DB.
#
# Why this script exists:
#   CLAUDE.md sec. 7 forbids committing secrets. The cron bodies in
#   0008_send_reminders_cron.sql and 0014_daily_summary_cron.sql only
#   read GUCs via current_setting(); this script is the only place that
#   writes them.
#
# GUCs provisioned (any subset, depending on which envs are set):
#   * app.settings.service_role_key      -- always set (required)
#   * app.settings.send_reminders_url    -- if SEND_REMINDERS_URL is set
#   * app.settings.send_daily_summary_url -- if SEND_DAILY_SUMMARY_URL is set
#
# Why both URLs are independently optional:
#   * test-cron.sh calls setup-cron.sh with only SEND_REMINDERS_URL set --
#     it does not need the daily-summary URL to test the reminder cron.
#   * test-daily-summary.sh (Step 10.1.d) calls setup-cron.sh with only
#     SEND_DAILY_SUMMARY_URL set -- it does not need the reminder URL to
#     test the daily-summary cron.
#   * Production bootstrap sets BOTH so both crons work. ALTER DATABASE
#     SET is idempotent; re-running with the same values is a no-op.
#   At least one URL must be set or the script aborts (running with
#   neither would only refresh the service-role key, which is rarely the
#   actual intent).
#
# Usage (local Supabase, both URLs):
#   SEND_REMINDERS_URL=http://host.docker.internal:54321/functions/v1/send-reminders \
#   SEND_DAILY_SUMMARY_URL=http://host.docker.internal:54321/functions/v1/send-daily-summary \
#   SERVICE_ROLE_KEY="$(supabase status -o json | jq -r .SERVICE_ROLE_KEY)" \
#   scripts/setup-cron.sh
#
#   No DATABASE_URL needed locally -- the script defaults to
#   postgresql://supabase_admin@127.0.0.1:54322/postgres (trust auth on the
#   stock Supabase local stack). If host psql is missing, the script falls
#   back to `docker exec` into supabase_db_member-mitra (override container
#   name with SUPABASE_DB_CONTAINER).
#
# Usage (production):
#   DATABASE_URL=postgresql://<priv-user>:<pw>@<host>:5432/postgres \
#   SEND_REMINDERS_URL=https://<project-ref>.supabase.co/functions/v1/send-reminders \
#   SEND_DAILY_SUMMARY_URL=https://<project-ref>.supabase.co/functions/v1/send-daily-summary \
#   SERVICE_ROLE_KEY=<jwt-from-Supabase-dashboard> \
#   scripts/setup-cron.sh
#
#   The DATABASE_URL role MUST have permission to ALTER DATABASE for
#   customized parameters (i.e. superuser, or the parameter has been
#   granted via GRANT SET ON PARAMETER). On managed Supabase, easiest is to
#   paste the ALTER DATABASE statements into the SQL Editor instead,
#   which runs them as a privileged role.
#
# Smoke test after running:
#   psql "$DATABASE_URL" -c "select jobname, schedule from cron.job;"
#   psql "$DATABASE_URL" -c "select net.http_post( \
#     url := current_setting('app.settings.send_reminders_url'), \
#     headers := jsonb_build_object('Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')), \
#     body := '{}'::jsonb);"
# Then check cron.job_run_details for the next scheduled firing.
set -euo pipefail

REM_URL="${SEND_REMINDERS_URL:-}"
SUM_URL="${SEND_DAILY_SUMMARY_URL:-}"
KEY="${SERVICE_ROLE_KEY:-}"

if [[ -z "$KEY" ]]; then
  echo "ERROR: SERVICE_ROLE_KEY is not set." >&2
  echo "  Local: 'supabase status -o json | jq -r .SERVICE_ROLE_KEY'" >&2
  exit 1
fi
if [[ -z "$REM_URL" && -z "$SUM_URL" ]]; then
  echo "ERROR: at least one of SEND_REMINDERS_URL or SEND_DAILY_SUMMARY_URL must be set." >&2
  echo "  Local defaults:" >&2
  echo "    SEND_REMINDERS_URL=http://host.docker.internal:54321/functions/v1/send-reminders" >&2
  echo "    SEND_DAILY_SUMMARY_URL=http://host.docker.internal:54321/functions/v1/send-daily-summary" >&2
  exit 1
fi

# Default to a privileged local connection.
# Under Postgres 17 + Supabase local, `postgres` is NOT a superuser and the
# `postgres` database is owned by `supabase_admin`. `ALTER DATABASE ... SET
# app.settings.*` requires the parameter setter to be a superuser (or have
# GRANT SET ON PARAMETER), so connecting as `postgres` fails with
# `permission denied to set parameter ...`. Locally the `host all all
# 127.0.0.1/32 trust` rule lets us connect as `supabase_admin` without a
# password. In managed/production, set DATABASE_URL to a privileged role
# (the Supabase dashboard SQL Editor runs as that role; a CLI run needs the
# equivalent credentials).
DB_URL="${DATABASE_URL:-postgresql://supabase_admin@127.0.0.1:54322/postgres}"
DB_CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_member-mitra}"

run_psql() {
  if command -v psql >/dev/null 2>&1; then
    psql "$DB_URL" -v ON_ERROR_STOP=1 "$@"
  elif docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
    # No host psql -- fall back to the supabase_db container. Force TCP
    # loopback so pg_hba's "host ... trust" rule matches.
    docker exec -i "$DB_CONTAINER" \
      psql -h 127.0.0.1 -U supabase_admin -d postgres \
           -v ON_ERROR_STOP=1 "$@"
  else
    echo "ERROR: psql is not on PATH and Supabase container '$DB_CONTAINER' is not running." >&2
    echo "  Install Postgres client tools, or run 'supabase start' first." >&2
    exit 2
  fi
}

# psql :'var' interpolation safely quote-wraps each value -- handles embedded
# single quotes and any other special chars without shell escaping bugs.
# We write the service-role key on every invocation (idempotent ALTER) and
# each URL only if its env var is non-empty.
run_psql -v key="$KEY" <<'SQL'
alter database postgres set app.settings.service_role_key = :'key';
SQL
echo ">> app.settings.service_role_key set on database 'postgres'."

if [[ -n "$REM_URL" ]]; then
  run_psql -v url="$REM_URL" <<'SQL'
alter database postgres set app.settings.send_reminders_url = :'url';
SQL
  echo ">> app.settings.send_reminders_url set ($REM_URL)."
fi

if [[ -n "$SUM_URL" ]]; then
  run_psql -v url="$SUM_URL" <<'SQL'
alter database postgres set app.settings.send_daily_summary_url = :'url';
SQL
  echo ">> app.settings.send_daily_summary_url set ($SUM_URL)."
fi

echo "   pg_cron's background worker reconnects per firing, so the next"
echo "   scheduled fire picks the new values up automatically."
