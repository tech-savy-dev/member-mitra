// Pure orchestrator for the bulk-import flow. Same Deps-injection shape as
// `src/lib/reminders/processReminders.ts` -- everything that touches a file,
// a network, or a database arrives as a callback so the orchestrator stays
// unit-testable without Supabase / fetch / a real File object.
//
// Flow:
//   1. parse() once -> { rows, parseErrors }.
//   2. validateRows(rows, ctx) -> split into valid + rejected (per-row +
//      intra-file phone dupes).
//   3. Chunk the valid set at batchSize (default 50) and invoke insertBatch
//      per chunk. Per-row insert failures get folded into rejected[] so the
//      caller sees one merged "didn't make it" list.
//   4. Return { inserted, rejected, parseErrors, batchesProcessed }.
//
// The 50-row batch size matches reminders' DEFAULT_BATCH_SIZE -- same
// rationale (Supabase row-limit ergonomics + edge-function wall-clock).

import { chunk } from '../reminders/chunk.ts';
import { validateRows } from './validate.ts';
import type {
  ImportSummary,
  NormalizedRow,
  ParseResult,
  RejectedRow,
  ValidateContext,
} from './index.ts';

export const DEFAULT_IMPORT_BATCH_SIZE = 50;

export type ProcessImportDeps = {
  // Read the source file and return raw rows + parser-level errors. The
  // glue layer wires this to `parseFile(file)`; tests pass a stub.
  parse: () => Promise<ParseResult>;

  // Validation context: gym's plans, existing phones, country code. Caller
  // computes this once before calling processImport.
  ctx: ValidateContext;

  // Persist a batch. Returns the indices within the batch that failed (with
  // a human-readable error per failure). Empty `failed` array = all rows
  // inserted. The glue layer wires this to a Supabase `.insert([...])`
  // call, mapping postgres unique-violation / RLS / network errors.
  insertBatch: (rows: NormalizedRow[]) => Promise<{
    failed: Array<{ index: number; error: string }>;
  }>;

  // Defaults to DEFAULT_IMPORT_BATCH_SIZE.
  batchSize?: number;
};

export async function processImport(
  deps: ProcessImportDeps,
): Promise<ImportSummary> {
  const batchSize = deps.batchSize ?? DEFAULT_IMPORT_BATCH_SIZE;

  const parsed = await deps.parse();
  const { valid, rejected } = validateRows(parsed.rows, deps.ctx);

  const inserted: NormalizedRow[] = [];
  const insertRejected: RejectedRow[] = [];
  let batchesProcessed = 0;

  // Chunk the validated entries (not just NormalizedRow[]) so we can map a
  // batch-local failure index back to the original rowIndex/raw for the
  // rejected-table.
  const batches = chunk(valid, batchSize);
  for (const batch of batches) {
    const rows = batch.map((entry) => entry.row);
    const result = await deps.insertBatch(rows);
    batchesProcessed += 1;

    const failedByIndex = new Map<number, string>();
    for (const f of result.failed) failedByIndex.set(f.index, f.error);

    batch.forEach((entry, i) => {
      const error = failedByIndex.get(i);
      if (error) {
        insertRejected.push({
          rowIndex: entry.rowIndex,
          raw: entry.raw,
          errors: [`insert: ${error}`],
        });
      } else {
        inserted.push(entry.row);
      }
    });
  }

  // Merge validation-rejected + insert-rejected; sort by original rowIndex
  // so the UI's rejected table reads top-to-bottom in source-file order
  // regardless of which stage caught each row.
  const allRejected = [...rejected, ...insertRejected].sort(
    (a, b) => a.rowIndex - b.rowIndex,
  );

  return {
    inserted,
    rejected: allRejected,
    parseErrors: parsed.parseErrors,
    batchesProcessed,
  };
}
