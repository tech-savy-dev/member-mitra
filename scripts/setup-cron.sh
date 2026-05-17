#!/usr/bin/env bash
# setup-cron.sh
# Bootstrap the Postgres GUCs that 0008_send_reminders_cron.sql reads at
# job runtime. RUN ONCE per Postgres database -- re-run after every
# `supabase db reset`, since database-level GUCs get dropped with the DB.
#
# Why this script exists:
#   CLAUDE.md §7 forbids committing secrets. The cron body in 0008 only
#   reads `app.settings.send_reminders_url` + `app.settings.service_role_key`
#   via current_setting(); this script is the only place that writes them.
#
# Usage (local Supabase):
#   SEND_REMINDERS_URL=http://host.docker.internal:54321/functions/v1/send-reminders \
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
#   SERVICE_ROLE_KEY=<jwt-from-Supabase-dashboard> \
#   scripts/setup-cron.sh
#
#   The DATABASE_URL role MUST have permission to ALTER DATABASE for
#   customized parameters (i.e. superuser, or the parameter has been
#   granted via GRANT SET ON PARAMETER). On managed Supabase, easiest is to
#   paste the two ALTER DATABASE statements into the SQL Editor instead,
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

URL="${SEND_REMINDERS_URL:-}"
KEY="${SERVICE_ROLE_KEY:-}"

if [[ -z "$URL" ]]; then
  echo "ERROR: SEND_REMINDERS_URL is not set." >&2
  echo "  Local default: http://host.docker.internal:54321/functions/v1/send-reminders" >&2
  exit 1
fi
if [[ -z "$KEY" ]]; then
  echo "ERROR: SERVICE_ROLE_KEY is not set." >&2
  echo "  Local: 'supabase status -o json | jq -r .SERVICE_ROLE_KEY'" >&2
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
    psql "$DB_URL" -v ON_ERROR_STOP=1 -v key="$KEY" -v url="$URL" "$@"
  elif docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
    # No host psql -- fall back to the supabase_db container. Force TCP
    # loopback so pg_hba's "host ... trust" rule matches.
    docker exec -i "$DB_CONTAINER" \
      psql -h 127.0.0.1 -U supabase_admin -d postgres \
           -v ON_ERROR_STOP=1 -v key="$KEY" -v url="$URL" "$@"
  else
    echo "ERROR: psql is not on PATH and Supabase container '$DB_CONTAINER' is not running." >&2
    echo "  Install Postgres client tools, or run 'supabase start' first." >&2
    exit 2
  fi
}

# psql :'var' interpolation safely quote-wraps the value -- handles embedded
# single quotes and any other special chars without shell escaping bugs.
run_psql <<'SQL'
alter database postgres set app.settings.service_role_key = :'key';
alter database postgres set app.settings.send_reminders_url = :'url';
SQL

echo ">> GUCs set on database 'postgres'."
echo "   pg_cron's background worker reconnects per firing, so the next"
echo "   hourly fire picks the new values up automatically."
