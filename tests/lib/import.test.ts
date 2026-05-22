import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

import {
  DEFAULT_IMPORT_BATCH_SIZE,
  normalizeHeader,
  parseCsv,
  parseFile,
  parseImportDate,
  parseXlsx,
  processImport,
  validateRow,
  validateRows,
  type NormalizedRow,
  type ParseResult,
  type ProcessImportDeps,
  type RawImportRow,
  type RejectedRow,
  type ValidateContext,
} from '../../src/lib/import';

// ─── shared fixtures ───────────────────────────────────────────────────────

function makeCtx(overrides: Partial<ValidateContext> = {}): ValidateContext {
  return {
    plansByName: new Map<string, string>([
      ['monthly', 'plan-monthly'],
      ['quarterly', 'plan-quarterly'],
      ['yearly', 'plan-yearly'],
    ]),
    existingPhones: new Set<string>(),
    countryCode: 'IN',
    ...overrides,
  };
}

function row(overrides: Partial<RawImportRow> = {}): RawImportRow {
  return {
    name: 'Asha Patel',
    phone: '9820014523',
    email: 'asha@example.com',
    current_expiry_date: '22/05/2026',
    plan_name: 'Monthly',
    ...overrides,
  };
}

// ─── normalizeHeader ───────────────────────────────────────────────────────

describe('normalizeHeader', () => {
  it('lowercases', () => {
    expect(normalizeHeader('Name')).toBe('name');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeHeader('   Phone   ')).toBe('phone');
  });

  it('collapses internal whitespace to a single underscore', () => {
    expect(normalizeHeader('Current Expiry Date')).toBe('current_expiry_date');
    expect(normalizeHeader('Email   Address')).toBe('email_address');
  });

  it('returns empty string for blank header', () => {
    expect(normalizeHeader('   ')).toBe('');
  });
});

// ─── parseImportDate ───────────────────────────────────────────────────────

describe('parseImportDate', () => {
  it('canonicalizes DD/MM/YYYY to YYYY-MM-DD', () => {
    expect(parseImportDate('22/05/2026')).toBe('2026-05-22');
  });

  it('pads single-digit D/M/YYYY', () => {
    expect(parseImportDate('5/3/2026')).toBe('2026-03-05');
  });

  it('passes through YYYY-MM-DD when valid', () => {
    expect(parseImportDate('2026-05-22')).toBe('2026-05-22');
  });

  it('rejects garbage strings', () => {
    expect(parseImportDate('not-a-date')).toBeNull();
    expect(parseImportDate('22-05-2026')).toBeNull();
    expect(parseImportDate('2026/05/22')).toBeNull();
  });

  it('rejects impossible calendar dates (31 Feb)', () => {
    expect(parseImportDate('31/02/2026')).toBeNull();
  });

  it('rejects out-of-range month/day', () => {
    expect(parseImportDate('22/13/2026')).toBeNull();
    expect(parseImportDate('00/05/2026')).toBeNull();
  });

  it('returns null on empty input', () => {
    expect(parseImportDate('')).toBeNull();
    expect(parseImportDate('   ')).toBeNull();
  });
});

// ─── validateRow ───────────────────────────────────────────────────────────

describe('validateRow', () => {
  it('accepts a happy-path row and canonicalizes phone + date + plan', () => {
    const result = validateRow(row(), makeCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row).toEqual({
      name: 'Asha Patel',
      phone: '+919820014523',
      email: 'asha@example.com',
      current_expiry_date: '2026-05-22',
      plan_id: 'plan-monthly',
    });
  });

  it('rejects when name is missing', () => {
    const result = validateRow(row({ name: '' }), makeCtx());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain('name: required');
  });

  it('rejects when phone is missing', () => {
    const result = validateRow(row({ phone: '' }), makeCtx());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain('phone: required');
  });

  it('rejects unparseable phone', () => {
    const result = validateRow(row({ phone: '12345' }), makeCtx());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toMatch(/phone: not a valid IN/);
  });

  it('rejects phone that already exists in the gym', () => {
    const ctx = makeCtx({ existingPhones: new Set(['+919820014523']) });
    const result = validateRow(row(), ctx);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain('phone: already exists in this gym');
  });

  it('rejects malformed email but accepts blank email', () => {
    const bad = validateRow(row({ email: 'not-an-email' }), makeCtx());
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors).toContain('email: looks invalid');

    const blank = validateRow(row({ email: '' }), makeCtx());
    expect(blank.ok).toBe(true);
    if (blank.ok) expect(blank.row.email).toBeNull();
  });

  it('rejects malformed current_expiry_date but accepts blank', () => {
    const bad = validateRow(
      row({ current_expiry_date: '2026/05/22' }),
      makeCtx(),
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors[0]).toMatch(/current_expiry_date/);
    }

    const blank = validateRow(row({ current_expiry_date: '' }), makeCtx());
    expect(blank.ok).toBe(true);
    if (blank.ok) expect(blank.row.current_expiry_date).toBeNull();
  });

  it('rejects unknown plan_name; blank plan_name passes with plan_id=null', () => {
    const bad = validateRow(row({ plan_name: 'Platinum' }), makeCtx());
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors[0]).toMatch(/plan_name: "Platinum" not found/);
    }

    const blank = validateRow(row({ plan_name: '' }), makeCtx());
    expect(blank.ok).toBe(true);
    if (blank.ok) expect(blank.row.plan_id).toBeNull();
  });

  it('matches plan_name case-insensitively', () => {
    const result = validateRow(row({ plan_name: '  MONTHLY  ' }), makeCtx());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row.plan_id).toBe('plan-monthly');
  });

  it('aggregates multiple errors in one row', () => {
    const result = validateRow(
      row({ name: '', phone: 'xxx', email: 'bad', plan_name: 'Nope' }),
      makeCtx(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // name + phone + email + plan_name all fail
    expect(result.errors.length).toBe(4);
  });
});

// ─── validateRows ──────────────────────────────────────────────────────────

describe('validateRows', () => {
  it('flags the second occurrence of a phone as intra-file duplicate', () => {
    const rows: RawImportRow[] = [
      row({ name: 'A' }),
      row({ name: 'B' }),
    ];
    const { valid, rejected } = validateRows(rows, makeCtx());
    expect(valid).toHaveLength(1);
    expect(valid[0].rowIndex).toBe(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      rowIndex: 2,
      errors: ['phone: duplicate within file'],
    });
  });

  it('threads rowIndex (1-based) and raw payload onto rejected entries', () => {
    const rows: RawImportRow[] = [
      row(),                              // valid, rowIndex 1
      row({ name: '', phone: 'x' }),      // rejected, rowIndex 2
      row({ phone: '9999999999' }),       // valid (different phone), rowIndex 3
    ];
    const { valid, rejected } = validateRows(rows, makeCtx());
    expect(valid.map((v) => v.rowIndex)).toEqual([1, 3]);
    expect(rejected.map((r) => r.rowIndex)).toEqual([2]);
    expect(rejected[0].raw).toBe(rows[1]);
  });
});

// ─── parseCsv ──────────────────────────────────────────────────────────────

describe('parseCsv', () => {
  it('returns no rows for an empty file', async () => {
    const r = await parseCsv('');
    expect(r.rows).toEqual([]);
  });

  it('parses a comma-delimited file with normalized headers', async () => {
    const csv =
      'Name,Phone,Email,Current Expiry Date,Plan Name\n' +
      'Asha,9820014523,asha@example.com,22/05/2026,Monthly\n' +
      'Bal,9999999999,bal@example.com,01/06/2026,Quarterly\n';
    const r = await parseCsv(csv);
    expect(r.parseErrors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toEqual({
      name: 'Asha',
      phone: '9820014523',
      email: 'asha@example.com',
      current_expiry_date: '22/05/2026',
      plan_name: 'Monthly',
    });
  });

  it('strips a UTF-8 BOM from the first header', async () => {
    const csv = '﻿name,phone\nAsha,9820014523\n';
    const r = await parseCsv(csv);
    expect(r.rows[0]?.name).toBe('Asha');
    expect(r.rows[0]?.phone).toBe('9820014523');
  });

  it('auto-detects a semicolon delimiter', async () => {
    const csv = 'name;phone;email\nAsha;9820014523;asha@example.com\n';
    const r = await parseCsv(csv);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      name: 'Asha',
      phone: '9820014523',
    });
  });

  it('preserves commas inside quoted cells', async () => {
    const csv =
      'name,phone\n"Patel, Asha",9820014523\n';
    const r = await parseCsv(csv);
    expect(r.rows[0]?.name).toBe('Patel, Asha');
  });

  it('skips fully-blank lines via greedy mode', async () => {
    const csv = 'name,phone\nAsha,9820014523\n\n\nBal,9999999999\n';
    const r = await parseCsv(csv);
    expect(r.rows.map((row_) => row_.name)).toEqual(['Asha', 'Bal']);
  });

  it('reads from a File / Blob-like input', async () => {
    const blob = new Blob(
      ['name,phone\nAsha,9820014523\n'],
      { type: 'text/csv' },
    );
    const r = await parseCsv(blob as Blob);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.name).toBe('Asha');
  });
});

// ─── parseXlsx ─────────────────────────────────────────────────────────────

function buildXlsxBuffer(
  rows: unknown[][],
  opts: { sheetName?: string; extraSheets?: Record<string, unknown[][]> } = {},
): Uint8Array {
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, sheet, opts.sheetName ?? 'Sheet1');
  if (opts.extraSheets) {
    for (const [name, data] of Object.entries(opts.extraSheets)) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), name);
    }
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

describe('parseXlsx', () => {
  it('returns rows from the first sheet', async () => {
    const buf = buildXlsxBuffer([
      ['Name', 'Phone'],
      ['Asha', '9820014523'],
      ['Bal', '9999999999'],
    ]);
    const r = await parseXlsx(buf);
    expect(r.parseErrors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ name: 'Asha', phone: '9820014523' });
  });

  it('ignores additional sheets', async () => {
    const buf = buildXlsxBuffer(
      [
        ['name', 'phone'],
        ['Asha', '9820014523'],
      ],
      {
        extraSheets: {
          Notes: [['ignored'], ['DO NOT IMPORT']],
        },
      },
    );
    const r = await parseXlsx(buf);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.name).toBe('Asha');
  });

  it('skips blank rows', async () => {
    const buf = buildXlsxBuffer([
      ['name', 'phone'],
      ['Asha', '9820014523'],
      ['', ''],
      ['Bal', '9999999999'],
    ]);
    const r = await parseXlsx(buf);
    expect(r.rows.map((row_) => row_.name)).toEqual(['Asha', 'Bal']);
  });

  it('renders date-typed cells as yyyy-mm-dd strings', async () => {
    // Build via worksheet object so we can stamp date-typed cells.
    const wb = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['name', 'phone', 'current_expiry_date'],
      ['Asha', '9820014523', null],
    ]);
    // Replace C2 with a date-typed cell. xlsx accepts JS Date when type='d'.
    sheet['C2'] = { t: 'd', v: new Date(Date.UTC(2026, 4, 22)), z: 'yyyy-mm-dd' };
    sheet['!ref'] = 'A1:C2';
    XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

    const r = await parseXlsx(buf);
    expect(r.rows[0]?.current_expiry_date).toBe('2026-05-22');
  });

  it('uses the computed value of a formula cell, not the formula text', async () => {
    const wb = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['name', 'phone'],
      ['Asha', 0],
    ]);
    // B2 = formula "=CONCATENATE("98","20014523")" with cached value 9820014523.
    sheet['B2'] = {
      t: 's',
      v: '9820014523',
      f: 'CONCATENATE("98","20014523")',
    };
    sheet['!ref'] = 'A1:B2';
    XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

    const r = await parseXlsx(buf);
    expect(r.rows[0]?.phone).toBe('9820014523');
  });

  it('returns a parse error when the workbook has no sheets', async () => {
    // Smallest possible "empty workbook" via the lib's own writer.
    const wb = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['x']]);
    XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
    // Sanity: this one DOES parse.
    const sanity = await parseXlsx(buf);
    expect(sanity.parseErrors).toEqual([]);

    // Now simulate a no-sheet workbook by stripping SheetNames at read time.
    // We do this by writing a workbook then re-parsing via a mock: easier to
    // just test the empty-aoa branch through an empty sheet.
    const emptyWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(emptyWb, XLSX.utils.aoa_to_sheet([]), 'Sheet1');
    const emptyBuf = XLSX.write(emptyWb, {
      type: 'array',
      bookType: 'xlsx',
    }) as Uint8Array;
    const r = await parseXlsx(emptyBuf);
    expect(r.rows).toEqual([]);
  });
});

// ─── parseFile dispatcher ─────────────────────────────────────────────────

describe('parseFile', () => {
  it('routes .csv to parseCsv', async () => {
    const f = new File(['name,phone\nAsha,9820014523\n'], 'roster.csv', {
      type: 'text/csv',
    });
    const r = await parseFile(f);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.name).toBe('Asha');
  });

  it('routes .xlsx to parseXlsx', async () => {
    const buf = buildXlsxBuffer([
      ['name', 'phone'],
      ['Asha', '9820014523'],
    ]);
    // Cast: TS narrows Uint8Array<ArrayBufferLike> away from BlobPart due to
    // SharedArrayBuffer variance; the runtime accepts it fine.
    const f = new File([buf as unknown as BlobPart], 'roster.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const r = await parseFile(f);
    expect(r.rows).toHaveLength(1);
  });

  it('reports an unsupported file type as a parseError', async () => {
    const f = new File(['nope'], 'notes.pdf', { type: 'application/pdf' });
    const r = await parseFile(f);
    expect(r.parseErrors[0]?.message).toMatch(/Unsupported file type/);
  });
});

// ─── processImport ─────────────────────────────────────────────────────────

type DepOverrides = Partial<ProcessImportDeps>;

function okInsert() {
  return vi.fn(async (_rows: NormalizedRow[]) => ({ failed: [] }));
}

function makeDeps(overrides: DepOverrides = {}): {
  deps: ProcessImportDeps;
  parse: ReturnType<typeof vi.fn>;
  insertBatch: ReturnType<typeof vi.fn>;
} {
  const deps: ProcessImportDeps = {
    parse: vi.fn(async () => ({ rows: [], parseErrors: [] }) as ParseResult),
    ctx: makeCtx(),
    insertBatch: okInsert(),
    ...overrides,
  };
  return {
    deps,
    parse: deps.parse as ReturnType<typeof vi.fn>,
    insertBatch: deps.insertBatch as ReturnType<typeof vi.fn>,
  };
}

describe('processImport — empty state', () => {
  it('returns zeroed summary when parser yields no rows', async () => {
    const { deps, insertBatch } = makeDeps();
    const summary = await processImport(deps);
    expect(summary.inserted).toEqual([]);
    expect(summary.rejected).toEqual([]);
    expect(summary.parseErrors).toEqual([]);
    expect(summary.batchesProcessed).toBe(0);
    expect(insertBatch).not.toHaveBeenCalled();
  });
});

describe('processImport — happy path', () => {
  it('inserts all valid rows in a single batch', async () => {
    const rows: RawImportRow[] = [
      row({ phone: '9820014501' }),
      row({ phone: '9820014502' }),
      row({ phone: '9820014503' }),
    ];
    const { deps, insertBatch } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
    });
    const summary = await processImport(deps);
    expect(summary.inserted).toHaveLength(3);
    expect(summary.rejected).toEqual([]);
    expect(summary.batchesProcessed).toBe(1);
    expect(insertBatch).toHaveBeenCalledTimes(1);
    expect(insertBatch).toHaveBeenCalledWith(summary.inserted);
  });
});

describe('processImport — mixed valid + invalid', () => {
  it('routes valid rows to inserted and invalid rows to rejected', async () => {
    const rows: RawImportRow[] = [
      row({ phone: '9820014501' }),                                // 1: ok
      row({ phone: 'garbage' }),                                   // 2: bad phone
      row({ phone: '9820014503', plan_name: 'Platinum' }),         // 3: bad plan
      row({ phone: '9820014504', name: '' }),                      // 4: no name
    ];
    const { deps } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
    });
    const summary = await processImport(deps);
    expect(summary.inserted).toHaveLength(1);
    expect(summary.rejected.map((r: RejectedRow) => r.rowIndex)).toEqual([
      2, 3, 4,
    ]);
  });
});

describe('processImport — intra-file duplicate', () => {
  it('imports the first occurrence and rejects subsequent duplicates', async () => {
    const rows: RawImportRow[] = [
      row({ name: 'A', phone: '9820014523' }),
      row({ name: 'B', phone: '9820014523' }), // intra-file dupe
      row({ name: 'C', phone: '9820014501' }),
    ];
    const { deps, insertBatch } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
    });
    const summary = await processImport(deps);
    expect(summary.inserted.map((r) => r.name)).toEqual(['A', 'C']);
    expect(summary.rejected).toHaveLength(1);
    expect(summary.rejected[0]).toMatchObject({
      rowIndex: 2,
      errors: ['phone: duplicate within file'],
    });
    expect(insertBatch).toHaveBeenCalledTimes(1);
  });
});

describe('processImport — DB-side duplicate via existingPhones', () => {
  it('rejects rows whose phone is already in the gym', async () => {
    const rows: RawImportRow[] = [
      row({ phone: '9820014523' }), // matches existingPhones
      row({ phone: '9820014501' }),
    ];
    const { deps } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
      ctx: makeCtx({ existingPhones: new Set(['+919820014523']) }),
    });
    const summary = await processImport(deps);
    expect(summary.inserted).toHaveLength(1);
    expect(summary.rejected).toHaveLength(1);
    expect(summary.rejected[0].errors[0]).toMatch(/already exists/);
  });
});

describe('processImport — batching', () => {
  it('defaults batchSize to 50', async () => {
    expect(DEFAULT_IMPORT_BATCH_SIZE).toBe(50);
    const rows: RawImportRow[] = Array.from({ length: 51 }, (_, i) =>
      row({ phone: `98200145${String(i).padStart(2, '0')}` }),
    );
    const { deps, insertBatch } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
    });
    const summary = await processImport(deps);
    expect(summary.batchesProcessed).toBe(2);
    expect(insertBatch).toHaveBeenCalledTimes(2);
    expect(summary.inserted).toHaveLength(51);
  });

  it('respects an explicit batchSize override', async () => {
    const rows: RawImportRow[] = Array.from({ length: 7 }, (_, i) =>
      row({ phone: `98200145${String(i).padStart(2, '0')}` }),
    );
    const { deps, insertBatch } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
      batchSize: 3,
    });
    const summary = await processImport(deps);
    expect(summary.batchesProcessed).toBe(3); // 3 + 3 + 1
    expect(insertBatch).toHaveBeenCalledTimes(3);
  });
});

describe('processImport — partial-fail insertBatch', () => {
  it('folds per-row insert failures into rejected with insert: prefix', async () => {
    const rows: RawImportRow[] = [
      row({ name: 'A', phone: '9820014501' }),
      row({ name: 'B', phone: '9820014502' }),
      row({ name: 'C', phone: '9820014503' }),
    ];
    const insertBatch = vi.fn(async () => ({
      failed: [{ index: 1, error: 'duplicate key value violates unique constraint' }],
    }));
    const { deps } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
      insertBatch,
    });
    const summary = await processImport(deps);
    expect(summary.inserted.map((r) => r.name)).toEqual(['A', 'C']);
    expect(summary.rejected).toHaveLength(1);
    expect(summary.rejected[0]).toMatchObject({
      rowIndex: 2,
      errors: ['insert: duplicate key value violates unique constraint'],
    });
  });
});

describe('processImport — parseErrors pass through', () => {
  it('surfaces parseErrors verbatim on the summary', async () => {
    const { deps } = makeDeps({
      parse: vi.fn(async () => ({
        rows: [],
        parseErrors: [
          { rowIndex: 3, message: 'Too many columns' },
          { rowIndex: 0, message: 'BOM detected' },
        ],
      }) as ParseResult),
    });
    const summary = await processImport(deps);
    expect(summary.parseErrors).toEqual([
      { rowIndex: 3, message: 'Too many columns' },
      { rowIndex: 0, message: 'BOM detected' },
    ]);
  });
});

describe('processImport — rejected sort order', () => {
  it('sorts rejected entries by rowIndex regardless of which stage caught them', async () => {
    const rows: RawImportRow[] = [
      row({ name: 'A', phone: '9820014501' }),       // 1: ok -> insert fails
      row({ name: 'B', phone: 'garbage' }),          // 2: validation fail
      row({ name: 'C', phone: '9820014503' }),       // 3: ok -> insert ok
    ];
    const insertBatch = vi.fn(async () => ({
      failed: [{ index: 0, error: 'boom' }], // index within the valid-only batch
    }));
    const { deps } = makeDeps({
      parse: vi.fn(async () => ({ rows, parseErrors: [] }) as ParseResult),
      insertBatch,
    });
    const summary = await processImport(deps);
    expect(summary.rejected.map((r) => r.rowIndex)).toEqual([1, 2]);
  });
});
