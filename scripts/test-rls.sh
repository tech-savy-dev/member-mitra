#!/usr/bin/env bash
# Run the RLS / tenant-isolation SQL test suite against the local Supabase DB.
# Prefers the host psql if installed; falls back to running psql inside the
# Supabase Postgres container.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SQL_FILE="$ROOT/tests/rls.sql"

if [[ ! -f "$SQL_FILE" ]]; then
  echo "ERROR: $SQL_FILE not found" >&2
  exit 1
fi

DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_member-mitra}"

if command -v psql >/dev/null 2>&1; then
  echo ">> using host psql against $DB_URL"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$SQL_FILE"
elif docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  echo ">> using docker exec on container $CONTAINER"
  docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U postgres -d postgres < "$SQL_FILE"
else
  echo "ERROR: no psql on PATH and Supabase container '$CONTAINER' is not running." >&2
  echo "       Run 'supabase start' first." >&2
  exit 2
fi
