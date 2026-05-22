import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ImportSummary,
  NormalizedRow,
  ParseError,
  ParseResult,
  RejectedRow,
  ValidateContext,
  ValidatedEntry,
  ValidationOutcome,
} from '../../../src/lib/import';

const mocks = vi.hoisted(() => ({
  parseFile: vi.fn(),
  validateRows: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/import', () => ({
  parseFile: mocks.parseFile,
  validateRows: mocks.validateRows,
}));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return {
    ...actual,
    useToast: () => ({ toast: mocks.toast }),
  };
});

import BulkImportDialog, {
  type BulkImportSubmitResult,
} from '../../../src/components/members/BulkImportDialog';

const CTX: ValidateContext = {
  plansByName: new Map([['monthly', 'p-monthly']]),
  existingPhones: new Set(),
  countryCode: 'IN',
};

function makeRow(over: Partial<NormalizedRow> = {}): NormalizedRow {
  return {
    name: 'Rohan Sharma',
    phone: '+919820014523',
    email: null,
    current_expiry_date: null,
    plan_id: null,
    ...over,
  };
}

function makeEntry(rowIndex: number, over: Partial<NormalizedRow> = {}): ValidatedEntry {
  const row = makeRow(over);
  return {
    rowIndex,
    raw: {
      name: row.name,
      phone: row.phone,
      email: row.email ?? '',
      plan_name: '',
      current_expiry_date: row.current_expiry_date ?? '',
    },
    row,
  };
}

function makeRejected(rowIndex: number, errors: string[]): RejectedRow {
  return {
    rowIndex,
    raw: { name: 'X', phone: 'bad' },
    errors,
  };
}

function makeParseResult(over: Partial<ParseResult> = {}): ParseResult {
  return {
    rows: [],
    parseErrors: [],
    ...over,
  };
}

function makeValidation(over: Partial<ValidationOutcome> = {}): ValidationOutcome {
  return {
    valid: [],
    rejected: [],
    ...over,
  };
}

function makeSubmitResult(over: Partial<BulkImportSubmitResult> = {}): BulkImportSubmitResult {
  return {
    inserted: [],
    rejected: [],
    batchesProcessed: 0,
    ...over,
  };
}

function fileInput(): HTMLInputElement {
  // Hidden but in the DOM. Only the dropzone renders an <input type="file">,
  // so a single querySelector is unambiguous.
  const node = document.querySelector('input[type="file"]');
  if (!node) throw new Error('file input not found');
  return node as HTMLInputElement;
}

async function pickFile(file: File) {
  fireEvent.change(fileInput(), { target: { files: [file] } });
  // parseFile / validateRows are sync stubs but the dialog awaits them, so a
  // microtask flush is enough.
  await waitFor(() => expect(mocks.parseFile).toHaveBeenCalled());
}

function csvFile(content = 'name,phone\nRohan,9820014523') {
  return new File([content], 'members.csv', { type: 'text/csv' });
}

function renderDialog(props: {
  submitImport?: (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>;
  onImported?: (summary: ImportSummary) => void;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}) {
  return render(
    <BulkImportDialog
      open={props.open ?? true}
      onOpenChange={props.onOpenChange ?? (() => {})}
      ctx={CTX}
      submitImport={props.submitImport ?? (async () => makeSubmitResult())}
      onImported={props.onImported}
    />,
  );
}

beforeEach(() => {
  mocks.parseFile.mockReset();
  mocks.validateRows.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─── render gating ─────────────────────────────────────────────────────────

describe('BulkImportDialog — render gating', () => {
  it('renders nothing when open=false', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders the title + dropzone on open', () => {
    renderDialog({});
    expect(
      screen.getByRole('heading', { name: /bulk import members/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/drop a csv or excel file here/i)).toBeInTheDocument();
  });
});

// ─── template link ─────────────────────────────────────────────────────────

describe('BulkImportDialog — template link', () => {
  it('shows a Download CSV link in idle state pointing at the static template', () => {
    renderDialog({});
    const link = screen.getByRole('link', { name: /download csv/i });
    expect(link).toBeInTheDocument();
    expect(link.getAttribute('href')).toBe('/bulk-import-template.csv');
    expect(link).toHaveAttribute('download');
  });

  it('hides the Download CSV link once the dialog leaves idle (preview state)', async () => {
    const entry = makeEntry(1);
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [entry.raw] }));
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [entry] }));
    renderDialog({});

    expect(screen.getByRole('link', { name: /download csv/i })).toBeInTheDocument();

    await pickFile(csvFile());
    await screen.findByText('1 valid');

    expect(screen.queryByRole('link', { name: /download csv/i })).not.toBeInTheDocument();
  });
});

// ─── happy path ────────────────────────────────────────────────────────────

describe('BulkImportDialog — happy path', () => {
  it('parse -> preview -> import -> done, with merged summary + toast', async () => {
    const validEntry = makeEntry(1, { name: 'Rohan Sharma' });
    mocks.parseFile.mockResolvedValue(
      makeParseResult({ rows: [validEntry.raw] }),
    );
    mocks.validateRows.mockReturnValue(
      makeValidation({ valid: [validEntry] }),
    );
    const inserted = validEntry.row;
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () => makeSubmitResult({ inserted: [inserted], batchesProcessed: 1 }));
    const onImported = vi.fn();
    renderDialog({ submitImport, onImported });

    await pickFile(csvFile());

    // Preview state: file name + valid count visible, Import button enabled.
    expect(await screen.findByText('members.csv')).toBeInTheDocument();
    expect(screen.getByText('1 valid')).toBeInTheDocument();
    const importBtn = screen.getByRole('button', { name: /^import 1 member$/i });
    expect(importBtn).toBeEnabled();

    fireEvent.click(importBtn);

    // Done state: summary banner + Done button visible.
    await screen.findByText(/^1 member imported$/i);
    expect(submitImport).toHaveBeenCalledWith([inserted]);
    expect(onImported).toHaveBeenCalledWith(
      expect.objectContaining({
        inserted: [inserted],
        rejected: [],
        parseErrors: [],
        batchesProcessed: 1,
      }),
    );
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: '1 member imported' }),
    );
  });

  it('plural copy: "X members" / "X rows"', async () => {
    const e1 = makeEntry(1, { name: 'A', phone: '+919820014523' });
    const e2 = makeEntry(2, { name: 'B', phone: '+919820014524' });
    mocks.parseFile.mockResolvedValue(
      makeParseResult({ rows: [e1.raw, e2.raw] }),
    );
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [e1, e2] }));
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () =>
      makeSubmitResult({ inserted: [e1.row, e2.row], batchesProcessed: 1 }),
    );
    renderDialog({ submitImport });

    await pickFile(csvFile());

    expect(
      screen.getByRole('button', { name: /^import 2 members$/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^import 2 members$/i }));

    await screen.findByText(/^2 members imported$/i);
  });
});

// ─── preview state ─────────────────────────────────────────────────────────

describe('BulkImportDialog — preview state', () => {
  it('renders both badges when validation has valid + rejected', async () => {
    const entry = makeEntry(1);
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [entry.raw] }));
    mocks.validateRows.mockReturnValue(
      makeValidation({
        valid: [entry],
        rejected: [makeRejected(2, ['phone: required'])],
      }),
    );
    renderDialog({});
    await pickFile(csvFile());

    expect(await screen.findByText('1 valid')).toBeInTheDocument();
    expect(screen.getByText('1 invalid')).toBeInTheDocument();
  });

  it('disables Import button when zero valid rows', async () => {
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [{ name: '' }] }));
    mocks.validateRows.mockReturnValue(
      makeValidation({ rejected: [makeRejected(1, ['name: required'])] }),
    );
    renderDialog({});
    await pickFile(csvFile());

    const btn = await screen.findByRole('button', { name: /^import 0 members$/i });
    expect(btn).toBeDisabled();
  });

  it('"Choose different file" returns to idle dropzone', async () => {
    const entry = makeEntry(1);
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [entry.raw] }));
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [entry] }));
    renderDialog({});
    await pickFile(csvFile());

    expect(await screen.findByText('1 valid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /choose different file/i }));
    expect(screen.getByText(/drop a csv or excel file here/i)).toBeInTheDocument();
    expect(screen.queryByText('1 valid')).not.toBeInTheDocument();
  });
});

// ─── merge behavior on done ────────────────────────────────────────────────

describe('BulkImportDialog — done-state merge', () => {
  it('merges validation rejects + insert rejects, sorted by rowIndex', async () => {
    const valid1 = makeEntry(2, { name: 'Row2', phone: '+919820014523' });
    const valid2 = makeEntry(4, { name: 'Row4', phone: '+919820014525' });
    const validationReject = makeRejected(1, ['name: required']);
    mocks.parseFile.mockResolvedValue(
      makeParseResult({ rows: [{}, valid1.raw, {}, valid2.raw] }),
    );
    mocks.validateRows.mockReturnValue(
      makeValidation({
        valid: [valid1, valid2],
        rejected: [validationReject],
      }),
    );

    const insertReject: RejectedRow = {
      rowIndex: 4,
      raw: valid2.raw,
      errors: ['insert: duplicate key value'],
    };
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () =>
      makeSubmitResult({
        inserted: [valid1.row],
        rejected: [insertReject],
        batchesProcessed: 1,
      }),
    );
    const onImported = vi.fn();
    renderDialog({ submitImport, onImported });
    await pickFile(csvFile());

    fireEvent.click(screen.getByRole('button', { name: /^import 2 members$/i }));
    await screen.findByText(/^1 member imported$/i);

    expect(onImported).toHaveBeenCalledTimes(1);
    const summary = onImported.mock.calls[0][0] as ImportSummary;
    expect(summary.inserted).toEqual([valid1.row]);
    expect(summary.rejected.map((r) => r.rowIndex)).toEqual([1, 4]);
    expect(summary.rejected[1].errors[0]).toMatch(/duplicate key value/);
  });

  it('surfaces parseErrors in the done-state rejected table', async () => {
    // A valid row gets us to the done state; a non-row-fatal parse warning
    // rides alongside and must appear in the rejected-table.
    const entry = makeEntry(1);
    const parseError: ParseError = { rowIndex: 3, message: 'Bad delimiter' };
    mocks.parseFile.mockResolvedValue(
      makeParseResult({ rows: [entry.raw], parseErrors: [parseError] }),
    );
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [entry] }));
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () =>
      makeSubmitResult({ inserted: [entry.row], batchesProcessed: 1 }),
    );
    renderDialog({ submitImport });
    await pickFile(csvFile());

    fireEvent.click(screen.getByRole('button', { name: /^import 1 member$/i }));
    await screen.findByText(/^1 member imported$/i);

    expect(screen.getByText(/row 3: bad delimiter/i)).toBeInTheDocument();
  });

  it('warning toast (not success) when zero inserted', async () => {
    const entry = makeEntry(1);
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [entry.raw] }));
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [entry] }));
    const insertReject: RejectedRow = {
      rowIndex: 1,
      raw: entry.raw,
      errors: ['insert: row-level security'],
    };
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () =>
      makeSubmitResult({ rejected: [insertReject], batchesProcessed: 1 }),
    );
    renderDialog({ submitImport });
    await pickFile(csvFile());

    fireEvent.click(screen.getByRole('button', { name: /^import 1 member$/i }));
    await screen.findByText(/^0 members imported$/i);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'warning', title: 'No members imported' }),
    );
  });
});

// ─── error paths ───────────────────────────────────────────────────────────

describe('BulkImportDialog — error paths', () => {
  it('parseFile rejection routes to error panel with "Try again"', async () => {
    mocks.parseFile.mockRejectedValue(new Error('Unsupported file type'));
    renderDialog({});

    fireEvent.change(fileInput(), { target: { files: [csvFile()] } });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/unsupported file type/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /try again/i }),
    ).toBeInTheDocument();

    // Click "Try again" -> back to idle dropzone.
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(screen.getByText(/drop a csv or excel file here/i)).toBeInTheDocument();
  });

  it('submitImport rejection routes to error panel and skips toast', async () => {
    const entry = makeEntry(1);
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [entry.raw] }));
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [entry] }));
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () => {
      throw new Error('Network down');
    });
    renderDialog({ submitImport });
    await pickFile(csvFile());

    fireEvent.click(screen.getByRole('button', { name: /^import 1 member$/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/network down/i)).toBeInTheDocument();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

// ─── re-open reset ─────────────────────────────────────────────────────────

describe('BulkImportDialog — re-open reset', () => {
  it('closing + re-opening clears any previous state', async () => {
    const entry = makeEntry(1);
    mocks.parseFile.mockResolvedValue(makeParseResult({ rows: [entry.raw] }));
    mocks.validateRows.mockReturnValue(makeValidation({ valid: [entry] }));
    const submitImport = vi.fn<
      (rows: NormalizedRow[]) => Promise<BulkImportSubmitResult>
    >(async () => makeSubmitResult({ inserted: [entry.row], batchesProcessed: 1 }));
    const { rerender } = render(
      <BulkImportDialog
        open={true}
        onOpenChange={() => {}}
        ctx={CTX}
        submitImport={submitImport}
      />,
    );

    await pickFile(csvFile());
    fireEvent.click(screen.getByRole('button', { name: /^import 1 member$/i }));
    await screen.findByText(/^1 member imported$/i);

    // Close, then re-open.
    rerender(
      <BulkImportDialog
        open={false}
        onOpenChange={() => {}}
        ctx={CTX}
        submitImport={submitImport}
      />,
    );
    rerender(
      <BulkImportDialog
        open={true}
        onOpenChange={() => {}}
        ctx={CTX}
        submitImport={submitImport}
      />,
    );

    // Back to idle: dropzone visible, no "imported" banner.
    expect(screen.getByText(/drop a csv or excel file here/i)).toBeInTheDocument();
    expect(screen.queryByText(/^1 member imported$/i)).not.toBeInTheDocument();
  });
});
