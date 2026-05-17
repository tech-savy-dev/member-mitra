// Tiny array chunker. The reminder cron uses this to slice the expiring-set
// into 50-row batches so we can yield between batches if we get close to the
// Supabase Edge Functions 60s wall-clock (CLAUDE.md §12 step 6). Pure, no
// allocations beyond the result.
//
// Behaviour:
//   - size <= 0  → returns [] (a non-positive batch size means "don't run").
//   - size >= items.length → single chunk containing all items.
//   - empty input → [].
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size <= 0) return [];
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
