import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from '../ui';
import {
  parseFile,
  validateRows,
  type ImportSummary,
  type NormalizedRow,
  type ParseResult,
  type RejectedRow,
  type ValidateContext,
  type ValidationOutcome,
} from '../../lib/import';
import BulkImportDropzone from './BulkImportDropzone';
import BulkImportPreview from './BulkImportPreview';
import BulkImportRejectedTable from './BulkImportRejectedTable';

// Shape returned by the parent's submit handler. It only covers the insert
// stage -- the dialog already holds the validation rejects and parse errors
// it produced upstream, so the parent stays focused on "persist these rows".
// The dialog merges all three sources into the final summary the operator
// sees on the "done" screen.
export type BulkImportSubmitResult = {
  inserted: NormalizedRow[];
  rejected: RejectedRow[];          // per-row insert failures only
  batchesProcessed: number;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ctx: ValidateContext;
  // 3.3's MembersPage wires this to a Supabase insert loop that stamps
  // gym_id onto each row before insert. For 3.2's tests, this is a stub.
  submitImport: (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>;
  onImported?: (summary: ImportSummary) => void;
};

// Discriminated union for the dialog's flow. Each non-idle state carries the
// data the next state needs, so the renderer can `switch (state.status)` and
// access fields without optional chaining.
type DialogState =
  | { status: 'idle' }
  | { status: 'parsing'; file: File }
  | {
      status: 'preview';
      file: File;
      parseResult: ParseResult;
      validation: ValidationOutcome;
    }
  | {
      status: 'importing';
      file: File;
      parseResult: ParseResult;
      validation: ValidationOutcome;
    }
  | { status: 'done'; summary: ImportSummary }
  | { status: 'error'; message: string };

export default function BulkImportDialog({
  open,
  onOpenChange,
  ctx,
  submitImport,
  onImported,
}: Props) {
  const { toast } = useToast();
  const [state, setState] = useState<DialogState>({ status: 'idle' });

  // Reset every time the dialog re-opens so a previous session's preview /
  // summary doesn't leak into the next run. Mirrors MemberFormDialog's
  // open-keyed reset pattern.
  useEffect(() => {
    if (!open) return;
    setState({ status: 'idle' });
  }, [open]);

  async function handleFile(file: File) {
    setState({ status: 'parsing', file });
    try {
      const parseResult = await parseFile(file);
      const validation = validateRows(parseResult.rows, ctx);
      setState({ status: 'preview', file, parseResult, validation });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to read the file.';
      setState({ status: 'error', message });
    }
  }

  async function handleImport() {
    if (state.status !== 'preview') return;
    const { file, parseResult, validation } = state;
    const rows = validation.valid.map((entry) => entry.row);

    setState({ status: 'importing', file, parseResult, validation });
    try {
      const result = await submitImport(rows);
      // Merge: validation rejects + insert rejects, sorted by source rowIndex
      // so the rejected table reads top-to-bottom in the operator's file
      // order regardless of which stage caught each row.
      const mergedRejected = [...validation.rejected, ...result.rejected].sort(
        (a, b) => a.rowIndex - b.rowIndex,
      );
      const summary: ImportSummary = {
        inserted: result.inserted,
        rejected: mergedRejected,
        parseErrors: parseResult.parseErrors,
        batchesProcessed: result.batchesProcessed,
      };
      setState({ status: 'done', summary });
      // Fire the side-effect AFTER moving to done so the parent's optimistic
      // list refresh can race the operator dismissing the dialog -- they
      // never wait on each other.
      onImported?.(summary);
      toast({
        variant: summary.inserted.length > 0 ? 'success' : 'warning',
        title:
          summary.inserted.length > 0
            ? `${summary.inserted.length} member${summary.inserted.length === 1 ? '' : 's'} imported`
            : 'No members imported',
        description:
          summary.rejected.length > 0
            ? `${summary.rejected.length} row${summary.rejected.length === 1 ? '' : 's'} rejected.`
            : 'All rows imported successfully.',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to import members.';
      setState({ status: 'error', message });
    }
  }

  function handleCancel() {
    // From preview/done back to idle so the operator can pick a different
    // file without closing + re-opening the dialog.
    setState({ status: 'idle' });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Bulk import members</DialogTitle>
          <DialogDescription>
            Upload a CSV or Excel file with name, phone, optional email, plan,
            and expiry date. We&apos;ll preview the rows before importing.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {state.status === 'idle' ? (
            <>
              <BulkImportDropzone onFile={handleFile} />
              <p className="text-center text-xs text-neutral-600 dark:text-neutral-400">
                Need a template?{' '}
                <a
                  href="/bulk-import-template.csv"
                  download
                  className="font-medium text-indigo-700 hover:underline dark:text-indigo-300"
                >
                  Download CSV
                </a>
              </p>
            </>
          ) : null}

          {state.status === 'parsing' ? (
            <ParsingPanel fileName={state.file.name} />
          ) : null}

          {state.status === 'preview' ? (
            <BulkImportPreview
              fileName={state.file.name}
              validation={state.validation}
              parseErrorCount={state.parseResult.parseErrors.length}
            />
          ) : null}

          {state.status === 'importing' ? (
            <ImportingPanel
              fileName={state.file.name}
              count={state.validation.valid.length}
            />
          ) : null}

          {state.status === 'done' ? (
            <DonePanel summary={state.summary} />
          ) : null}

          {state.status === 'error' ? (
            <ErrorPanel message={state.message} />
          ) : null}
        </div>

        <DialogFooter>
          {state.status === 'idle' ? (
            <DialogClose asChild>
              <Button type="button" variant="secondary" size="lg">
                Cancel
              </Button>
            </DialogClose>
          ) : null}

          {state.status === 'preview' ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={handleCancel}
              >
                Choose different file
              </Button>
              <Button
                type="button"
                size="lg"
                onClick={handleImport}
                disabled={state.validation.valid.length === 0}
              >
                Import {state.validation.valid.length} member
                {state.validation.valid.length === 1 ? '' : 's'}
              </Button>
            </>
          ) : null}

          {state.status === 'parsing' || state.status === 'importing' ? (
            <Button type="button" size="lg" loading disabled>
              {state.status === 'parsing' ? 'Reading…' : 'Importing…'}
            </Button>
          ) : null}

          {state.status === 'done' ? (
            <DialogClose asChild>
              <Button type="button" size="lg">
                Done
              </Button>
            </DialogClose>
          ) : null}

          {state.status === 'error' ? (
            <>
              <DialogClose asChild>
                <Button type="button" variant="secondary" size="lg">
                  Close
                </Button>
              </DialogClose>
              <Button type="button" size="lg" onClick={handleCancel}>
                Try again
              </Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── sub-panels ────────────────────────────────────────────────────────────

function ParsingPanel({ fileName }: { fileName: string }) {
  return (
    <p
      role="status"
      aria-live="polite"
      className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
    >
      Reading <span className="font-medium">{fileName}</span>…
    </p>
  );
}

function ImportingPanel({
  fileName,
  count,
}: {
  fileName: string;
  count: number;
}) {
  return (
    <p
      role="status"
      aria-live="polite"
      className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-200"
    >
      Importing {count} row{count === 1 ? '' : 's'} from{' '}
      <span className="font-medium">{fileName}</span>…
    </p>
  );
}

function DonePanel({ summary }: { summary: ImportSummary }) {
  const insertedCount = summary.inserted.length;
  const rejectedCount = summary.rejected.length;
  return (
    <div className="space-y-4">
      <div
        role="status"
        className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/30"
      >
        <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">
          {insertedCount} member{insertedCount === 1 ? '' : 's'} imported
        </p>
        <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
          {rejectedCount > 0
            ? `${rejectedCount} row${rejectedCount === 1 ? '' : 's'} were rejected — see below.`
            : 'All rows imported cleanly.'}
        </p>
      </div>
      <BulkImportRejectedTable
        rejected={summary.rejected}
        parseErrors={summary.parseErrors}
      />
    </div>
  );
}

function ErrorPanel({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"
    >
      <p className="font-semibold">Something went wrong</p>
      <p className="mt-1 text-rose-700 dark:text-rose-300">{message}</p>
    </div>
  );
}
