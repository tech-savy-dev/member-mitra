// Barrel for the bulk-import pure logic. UI (`<BulkImportDialog />`, step 3.2)
// and glue (MembersPage wiring, step 3.3) import from here so the file layout
// underneath can move without touching consumers.
//
// Layering (mirrors `src/lib/reminders/`):
//   parsers.ts      -- pure: bytes/string -> RawImportRow[]
//   validate.ts     -- pure: RawImportRow -> NormalizedRow | errors[]
//   processImport.ts-- orchestrator: Deps-injected (parse, ctx, insertBatch)
//
// CLAUDE.md sec. 3.3 + sec. 8: nothing here knows Supabase / React / fetch.
// All side effects come through the Deps shape.

export {
  parseCsv,
  parseXlsx,
  parseFile,
  normalizeHeader,
  type ParseInput,
} from './parsers.ts';

export {
  validateRow,
  validateRows,
  parseImportDate,
  type ValidationResult,
  type ValidatedEntry,
  type ValidationOutcome,
} from './validate.ts';

export {
  processImport,
  DEFAULT_IMPORT_BATCH_SIZE,
  type ProcessImportDeps,
} from './processImport.ts';

// ─── shared types ──────────────────────────────────────────────────────────

// A single row coming out of either parser. Keys are normalized header names
// (lowercase, whitespace -> underscore). Values are pre-trimmed strings; xlsx
// dates surface as 'yyyy-mm-dd' strings via `dateNF` so the validator never
// has to think about Excel serial numbers.
export type RawImportRow = Record<string, string | number | undefined>;

// One per parser-level failure (malformed row, wrong delimiter, etc.). These
// are surfaced to the UI but don't gate the rest of the file -- valid rows
// still import per the "commit-valid + report-bad" policy (HANDOVER 3.0 #2).
export type ParseError = {
  rowIndex: number;        // 1-based data-row index, 0 if not row-specific
  message: string;
};

export type ParseResult = {
  rows: RawImportRow[];
  parseErrors: ParseError[];
};

// Insert-ready row. gym_id is NOT included -- the glue layer (3.3) stamps it
// onto each row before hitting Supabase, so this stays vendor/transport-neutral.
export type NormalizedRow = {
  name: string;
  phone: string;                          // E.164, e.g. +919820014523
  email: string | null;
  current_expiry_date: string | null;     // YYYY-MM-DD
  plan_id: string | null;
};

// One per row that didn't make it in. `errors` is a list of human-readable
// strings the UI renders verbatim in the rejected-table -- the operator can
// fix the source file and re-import the rejects.
export type RejectedRow = {
  rowIndex: number;        // 1-based data-row index
  raw: RawImportRow;
  errors: string[];
};

// Context the validator needs that isn't on a single row: the gym's plans
// (so plan_name strings can be resolved to plan_id) and the set of phone
// numbers already in members for that gym (so DB-side duplicates are caught
// in-process before the insert round-trips). Caller computes both once and
// reuses them across rows.
export type ValidateContext = {
  plansByName: Map<string, string>;       // key: name.toLowerCase().trim()
  existingPhones: Set<string>;            // E.164 form
  countryCode: string;                    // 'IN' for v1; threaded for sec. 8
};

export type ImportSummary = {
  inserted: NormalizedRow[];
  rejected: RejectedRow[];
  parseErrors: ParseError[];
  batchesProcessed: number;
};
