#!/usr/bin/env bash
# Run the RLS / tenant-isolation SQL test suite against the local Supabase DB.
# Prefers the host psql if installed; falls back to running psql inside the
# Supabase Postgres container.
#
# Runs tests/rls.sql first (foundational: gyms, profiles, members, plans),
# then every tests/db/*.sql (per-table suites added from Step 7.2 onward).
# Each file is its own psql invocation -> its own transaction -> its own
# ROLLBACK; ordering only matters in that a failure in tests/rls.sql aborts
# the whole run before the per-table suites bother to start.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FILES=("$ROOT/tests/rls.sql")
if compgen -G "$ROOT/tests/db/*.sql" > /dev/null; then
  while IFS= read -r f; do
    FILES+=("$f")
  done < <(find "$ROOT/tests/db" -maxdepth 1 -type f -name '*.sql' | sort)
fi

for SQL_FILE in "${FILES[@]}"; do
  if [[ ! -f "$SQL_FILE" ]]; then
    echo "ERROR: $SQL_FILE not found" >&2
    exit 1
  fi
done

DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_member-mitra}"

run_one() {
  local sql_file="$1"
  if command -v psql >/dev/null 2>&1; then
    echo ">> using host psql against $DB_URL -- $sql_file"
    psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$sql_file"
  elif docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
    echo ">> using docker exec on container $CONTAINER -- $sql_file"
    docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U postgres -d postgres < "$sql_file"
  else
    echo "ERROR: no psql on PATH and Supabase container '$CONTAINER' is not running." >&2
    echo "       Run 'supabase start' first." >&2
    exit 2
  fi
}

for SQL_FILE in "${FILES[@]}"; do
  run_one "$SQL_FILE"
done
