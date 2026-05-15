#!/usr/bin/env bash
# Regenerate src/types/database.ts from the LOCAL Supabase schema.
# Run after every migration change to keep TS types in sync with the DB.
#
# Strips two known sources of stdout pollution:
#   * "Connecting to db ..." status line from the supabase CLI
#   * <claude-code-hint .../> plugin marker emitted by the Claude Code wrapper
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/src/types/database.ts"

# npm spawns this script in a non-interactive shell that may miss ~/.local/bin.
# Add it so the binary installed via curl/tar (not brew) is reachable.
export PATH="$HOME/.local/bin:$PATH"

if ! command -v supabase >/dev/null 2>&1; then
  echo "ERROR: 'supabase' not on PATH. Install via brew or download from" >&2
  echo "       https://github.com/supabase/cli/releases" >&2
  exit 1
fi

supabase gen types typescript --local 2>/dev/null \
  | grep -v -E '^Connecting to db|<claude-code-hint' \
  > "$OUT"

# Sanity check: file should start with the expected header.
if ! head -1 "$OUT" | grep -q '^export type Json'; then
  echo "ERROR: $OUT does not look like generated Supabase types." >&2
  echo "       First line: $(head -1 "$OUT")" >&2
  exit 2
fi

echo "wrote $OUT ($(wc -l < "$OUT" | tr -d ' ') lines)"
