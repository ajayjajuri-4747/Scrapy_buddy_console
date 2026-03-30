/**
 * Parse CSV and Excel input files into normalized rows (array of objects).
 * First-class support for .csv, .xlsx, .xls.
 */

import fs from 'fs';
import path from 'path';
const { parse } = require('csv-parse/sync');
const XLSX = require('xlsx');
import type { ParsedInput } from './types';
import { CONSOLE_PILOT_FILTERED_LINKS_COLUMN } from './types';
import { UPLOADS_DIR } from './db';

const MAX_ROWS = 50_000;
const ALLOWED_EXT = ['.csv', '.xlsx', '.xls'];

export function isAllowedInputExt(filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return ALLOWED_EXT.includes(ext);
}

function normalizeRows(rows: unknown[][]): Record<string, unknown>[] {
  if (!rows.length) return [];
  const headers = rows[0].map((h) => String(h ?? '').trim() || `col_${String(rows[0].indexOf(h))}`);
  return rows.slice(1).map((row) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      obj[h] = row[i] ?? null;
    });
    return obj;
  });
}

export function parseCsv(filePath: string): Record<string, unknown>[] {
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = parse(raw, { columns: false, skip_empty_lines: true, relax_column_count: true });
  const rows = Array.isArray(parsed) ? parsed : [];
  if (rows.length > MAX_ROWS) throw new Error(`Too many rows (max ${MAX_ROWS})`);
  return normalizeRows(rows);
}

export function parseExcel(filePath: string): Record<string, unknown>[] {
  const buf = fs.readFileSync(filePath);
  const wb = XLSX.read(buf, { type: 'buffer' });
  const first = wb.SheetNames[0];
  if (!first) return [];
  const ws = wb.Sheets[first];
  const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }) as unknown[][];
  if (data.length > MAX_ROWS) throw new Error(`Too many rows (max ${MAX_ROWS})`);
  return normalizeRows(data);
}

/**
 * Parse an uploaded buffer (e.g. from multipart) into rows + metadata.
 */
export function parseInputBuffer(buffer: Buffer, fileName: string): ParsedInput {
  const ext = path.extname(fileName).toLowerCase();
  let rows: Record<string, unknown>[];
  if (ext === '.csv') {
    const raw = buffer.toString('utf8');
    const parsed = parse(raw, { columns: false, skip_empty_lines: true, relax_column_count: true });
    rows = normalizeRows(Array.isArray(parsed) ? parsed : []);
  } else if (ext === '.xlsx' || ext === '.xls') {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const first = wb.SheetNames[0];
    if (!first) return { rows: [], fileName, mimeType: undefined };
    const ws = wb.Sheets[first];
    const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }) as unknown[][];
    if (data.length > MAX_ROWS) throw new Error(`Too many rows (max ${MAX_ROWS})`);
    rows = normalizeRows(data);
  } else {
    throw new Error('Unsupported input format. Use .csv, .xlsx, or .xls');
  }
  return { rows, fileName, mimeType: undefined };
}

/**
 * Parse an input file (CSV or Excel) into rows + metadata.
 * filePath can be absolute or relative to uploads dir.
 */
export function parseInputFile(filePath: string, fileName?: string): ParsedInput {
  const full = path.isAbsolute(filePath) ? filePath : path.join(UPLOADS_DIR, filePath);
  if (!fs.existsSync(full)) throw new Error('Input file not found');
  const name = fileName ?? path.basename(filePath);
  const ext = path.extname(name).toLowerCase();
  let rows: Record<string, unknown>[];
  let mimeType: string | undefined;
  if (ext === '.csv') {
    rows = parseCsv(full);
    mimeType = 'text/csv';
  } else if (ext === '.xlsx' || ext === '.xls') {
    rows = parseExcel(full);
    mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else {
    throw new Error('Unsupported input format. Use .csv, .xlsx, or .xls');
  }
  return { rows, fileName: name, mimeType };
}

const FILTERED_LINKS_LOWER = 'filtered links';

/**
 * Console Pilot: validate that parsed rows have a column named "Filtered links" (case-insensitive).
 * Returns the actual column key used in the data so callers can read row[columnKey].
 */
export function validateFilteredLinks(rows: Record<string, unknown>[]): { valid: boolean; columnKey?: string } {
  if (!rows.length) return { valid: false };
  const first = rows[0];
  const keys = Object.keys(first);
  const columnKey = keys.find((k) => String(k).trim().toLowerCase() === FILTERED_LINKS_LOWER);
  if (!columnKey) return { valid: false };
  return { valid: true, columnKey };
}

/** Allowed row result statuses for POST batch-runs/:id/rows/:rowIndex/result */
export const BATCH_ROW_STATUSES: string[] = [
  'success',
  'no_data',
  'final_url_mismatch',
  'review_page_not_ready',
  'timeout',
  'script_runtime_error',
  'script_error', // legacy
  'navigation_interrupted',
  'runtime_interrupted',
  'probe_failed',
  'invalid_input',
  'skipped',
];
