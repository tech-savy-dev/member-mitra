import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui';
import type { ParseError, RejectedRow } from '../../lib/import';

type Props = {
  rejected: RejectedRow[];
  parseErrors: ParseError[];
};

// The "report-bad" half of the operator-locked commit-valid + report-bad
// policy (HANDOVER 3.0 #2). Renders every row that didn't make it in:
// parser-level failures (malformed delimiter, unsupported extension), row
// validation failures (bad phone, unknown plan), intra-file dupes, and
// per-row insert failures from `processImport`. All three types are
// already merged + sorted by `rowIndex` in `ImportSummary.rejected`; the
// only extra source we render are `parseErrors` (which don't make it into
// `rejected[]` since they describe the file, not a single row).
//
// Display order: parse errors first (likely a file-shape problem the
// operator must fix before re-uploading), then rejected rows in source
// order. The raw row payload is shown verbatim so the operator can match
// against the original CSV/Excel.
export default function BulkImportRejectedTable({ rejected, parseErrors }: Props) {
  if (rejected.length === 0 && parseErrors.length === 0) return null;

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
          Rows not imported
        </h3>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Fix these in the source file and re-upload — already-imported rows
          will be skipped as duplicates on the next run.
        </p>
      </div>

      {parseErrors.length > 0 ? (
        <ul
          aria-label="Parser warnings"
          className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"
        >
          {parseErrors.map((err, i) => (
            <li key={i}>
              {err.rowIndex > 0 ? `Row ${err.rowIndex}: ` : ''}
              {err.message}
            </li>
          ))}
        </ul>
      ) : null}

      {rejected.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-stone-200 dark:border-neutral-800">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Row</TableHead>
                <TableHead>Source data</TableHead>
                <TableHead>Why</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rejected.map((row) => (
                <TableRow key={`${row.rowIndex}-${row.errors.join('|')}`}>
                  <TableCell className="align-top text-neutral-500">
                    {row.rowIndex}
                  </TableCell>
                  <TableCell className="align-top">
                    <dl className="space-y-0.5 text-xs">
                      {Object.entries(row.raw).map(([k, v]) => (
                        <div key={k} className="flex gap-1.5">
                          <dt className="font-medium text-neutral-500">{k}:</dt>
                          <dd className="text-neutral-800 dark:text-neutral-200">
                            {v === undefined || v === '' ? (
                              <span className="text-neutral-400">—</span>
                            ) : (
                              String(v)
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </TableCell>
                  <TableCell className="align-top">
                    <ul className="space-y-0.5 text-xs text-rose-700 dark:text-rose-300">
                      {row.errors.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </div>
  );
}
