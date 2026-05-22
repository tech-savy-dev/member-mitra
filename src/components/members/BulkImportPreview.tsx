import {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui';
import type { ValidationOutcome } from '../../lib/import';

// Preview shown after parse + validateRows, before the operator commits the
// insert. Renders three numbers + the first 10 *valid* rows so the operator
// can sanity-check headers + values without scrolling through a 500-row file.
// Rejected rows are NOT shown here -- the rejected table appears after the
// import completes (since first-occurrence-wins for dupes means a row might
// validate fine here but get rejected once we see the second occurrence; the
// summary's `rejected` count already captures both pre- and post-insert).
const PREVIEW_LIMIT = 10;

type Props = {
  fileName: string;
  validation: ValidationOutcome;
  parseErrorCount: number;
};

export default function BulkImportPreview({
  fileName,
  validation,
  parseErrorCount,
}: Props) {
  const validCount = validation.valid.length;
  const rejectedCount = validation.rejected.length;
  const total = validCount + rejectedCount;
  const previewRows = validation.valid.slice(0, PREVIEW_LIMIT);
  const moreCount = Math.max(0, validCount - previewRows.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p
            className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-100"
            title={fileName}
          >
            {fileName}
          </p>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            {total} {total === 1 ? 'row' : 'rows'} parsed
            {parseErrorCount > 0 ? ` · ${parseErrorCount} parse warning(s)` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success" aria-label={`${validCount} valid rows`}>
            {validCount} valid
          </Badge>
          {rejectedCount > 0 ? (
            <Badge variant="danger" aria-label={`${rejectedCount} rejected rows`}>
              {rejectedCount} invalid
            </Badge>
          ) : null}
        </div>
      </div>

      {previewRows.length === 0 ? (
        // Empty state inside the surface, per DESIGN.md §"empty state inside
        // the table body, not below it". If validCount is 0 but rejectedCount
        // > 0, the operator still needs the rejected table to know why -- the
        // dialog renders it below (regardless of preview state).
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 p-6 text-center dark:border-neutral-700 dark:bg-neutral-900">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            No valid rows to preview
          </p>
          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
            Fix the errors in the source file and try again.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-stone-200 dark:border-neutral-800">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Row</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Expiry</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {previewRows.map((entry) => (
                <TableRow key={entry.rowIndex}>
                  <TableCell className="text-neutral-500">
                    {entry.rowIndex}
                  </TableCell>
                  <TableCell className="font-medium">{entry.row.name}</TableCell>
                  <TableCell>{entry.row.phone}</TableCell>
                  <TableCell>{entry.row.email ?? '—'}</TableCell>
                  <TableCell>
                    {entry.row.plan_id ? (
                      // We only have plan_id at this layer; the dialog passes
                      // through what the validator produced. Showing the id is
                      // unhelpful UX, but the raw plan_name from the source
                      // file is what the operator typed -- show that.
                      <span
                        className="truncate"
                        title={String(entry.raw.plan_name ?? '')}
                      >
                        {String(entry.raw.plan_name ?? '—')}
                      </span>
                    ) : (
                      <span className="text-neutral-500">—</span>
                    )}
                  </TableCell>
                  <TableCell>{entry.row.current_expiry_date ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {moreCount > 0 ? (
        <p className="text-xs text-neutral-500 dark:text-neutral-500">
          + {moreCount} more valid row{moreCount === 1 ? '' : 's'} not shown
        </p>
      ) : null}
    </div>
  );
}
