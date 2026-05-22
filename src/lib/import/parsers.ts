// File-format parsers for the bulk-import pipeline. Both libs are dynamic-
// imported so the main bundle stays under CLAUDE.md sec. 9's 200 KB budget:
// `papaparse` (~16 KB gz) and `xlsx` (~150 KB gz) only load when the import
// dialog actually opens.
//
// Both parsers normalize the input to the same shape so downstream code
// (`validateRow`, `processImport`) treats CSV and XLSX identically:
//   - column names: trimmed, lowercase, internal whitespace -> underscore.
//   - cell values: pre-trimmed strings. xlsx date cells become 'yyyy-mm-dd'
//     via `dateNF` so the validator's regex matches without thinking about
//     Excel's 1900-epoch serial-number quirk.
//   - empty rows: dropped before they reach the validator.

import type {
  ParseError,
  ParseResult,
  RawImportRow,
} from './index.ts';

export type ParseInput = File | Blob | string;

// Lowercase, trim, collapse internal whitespace -> single underscore.
// "Member Name" -> "member_name"; "  Phone  " -> "phone"; "Email Address" ->
// "email_address". No alias table -- a future "Mobile" -> "phone" mapping
// would go here, but until a real CSV in the wild needs it, YAGNI.
export function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, '_');
}

// ─── CSV ───────────────────────────────────────────────────────────────────

export async function parseCsv(input: ParseInput): Promise<ParseResult> {
  const Papa = (await import('papaparse')).default;

  // Strings parse synchronously inside papaparse; Blobs/Files we read into
  // memory first. CSV uploads are small (a gym's whole roster is < 50 KB) so
  // the streaming code path is unnecessary complexity.
  const text = typeof input === 'string' ? input : await input.text();

  const result = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    // 'greedy' also drops rows where every column is empty after split, which
    // commonly happens in Excel-exported CSVs (trailing blank lines).
    skipEmptyLines: 'greedy',
    transformHeader: normalizeHeader,
    // delimiter:'' triggers papaparse's auto-detect. It samples the first
    // few lines and picks ',' / ';' / '\t' / '|'. A file that switches
    // delimiter mid-stream surfaces as per-row errors below, not a crash.
    delimiter: '',
  });

  const rows: RawImportRow[] = [];
  for (const rec of result.data) {
    const cleaned: RawImportRow = {};
    for (const [k, v] of Object.entries(rec)) {
      if (!k) continue; // skip the empty-string column papaparse emits for
                       // unnamed trailing commas.
      cleaned[k] = coerceCell(v);
    }
    rows.push(cleaned);
  }

  const parseErrors: ParseError[] = result.errors.map((e) => ({
    // papaparse's `e.row` is 0-based over data rows (header excluded). +1
    // gives the user "row 1 = first data row" which matches the rejected
    // table they'll see.
    rowIndex: typeof e.row === 'number' ? e.row + 1 : 0,
    message: e.message,
  }));

  return { rows, parseErrors };
}

// ─── XLSX ──────────────────────────────────────────────────────────────────

export async function parseXlsx(
  input: File | Blob | ArrayBuffer | Uint8Array,
): Promise<ParseResult> {
  const XLSX = await import('xlsx');

  const buf = await toUint8Array(input);

  // cellDates:true converts date-typed cells to JS Date objects at read time;
  // sheet_to_json with raw:false + dateNF then re-serializes them to
  // 'yyyy-mm-dd'. Without this combo, Excel dates come through as numbers
  // (serial since 1900-01-01) and the validator's date regex never matches.
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });

  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return {
      rows: [],
      parseErrors: [{ rowIndex: 0, message: 'No sheets found in workbook' }],
    };
  }
  const sheet = wb.Sheets[sheetName];

  // header:1 returns array-of-arrays so we can normalize headers ourselves
  // before they become object keys. raw:false uses the cell's formatted
  // value, which means formula cells surface their *computed* value (not
  // the formula string) -- exactly what the import expects.
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    dateNF: 'yyyy-mm-dd',
    defval: '',
    blankrows: false,
  });

  if (aoa.length === 0) return { rows: [], parseErrors: [] };

  const headerRow = aoa[0] ?? [];
  const headers = headerRow.map((h) => normalizeHeader(String(h ?? '')));

  const rows: RawImportRow[] = [];
  for (let i = 1; i < aoa.length; i++) {
    const row = aoa[i] ?? [];
    if (row.length === 0 || row.every(isBlankCell)) continue;

    const rec: RawImportRow = {};
    headers.forEach((h, idx) => {
      if (!h) return; // unnamed columns can't map to a canonical field anyway
      rec[h] = coerceCell(row[idx]);
    });
    rows.push(rec);
  }

  return { rows, parseErrors: [] };
}

// ─── dispatcher ────────────────────────────────────────────────────────────

// File-extension based picker. MIME types are unreliable across browsers
// (Excel uploads sometimes arrive as 'application/octet-stream' on Safari /
// Windows Explorer drag-drops); the extension on the user's filename is the
// most stable signal we get.
export async function parseFile(input: File): Promise<ParseResult> {
  const name = (input.name ?? '').toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt')) {
    return parseCsv(input);
  }
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    return parseXlsx(input);
  }
  return {
    rows: [],
    parseErrors: [
      {
        rowIndex: 0,
        message: `Unsupported file type: ${input.name || '(no name)'}. Use .csv or .xlsx.`,
      },
    ],
  };
}

// ─── helpers ───────────────────────────────────────────────────────────────

// Cells arrive as string / number / Date / null / undefined / boolean from
// the two libs. The validator only wants string-ish input -- trimmed, blank
// becomes ''. Numbers are passed through unchanged so the validator can keep
// its "phone or current_expiry_date may be a number" affordance (e.g. someone
// exports a phone column without the +91 and Excel typed it as a number).
function coerceCell(v: unknown): string | number | undefined {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v).trim();
}

function isBlankCell(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '';
  return false;
}

async function toUint8Array(
  input: File | Blob | ArrayBuffer | Uint8Array,
): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  // File extends Blob in browsers; both expose arrayBuffer().
  const ab = await input.arrayBuffer();
  return new Uint8Array(ab);
}
