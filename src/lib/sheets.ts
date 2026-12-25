import type { WriteMode } from './types';
import { googleFetch } from './googleFetch';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

export const CANONICAL_HEADERS = [
  'date',
  'start_time',
  'duration_min',
  'active_duration_min',
  'pause_count',
  'pause_total_min',
  'distance_km',
  'avg_hr',
  'avg_hr_active',
  'max_hr',
  'avg_cadence_active',
  'max_cadence',
  'cadence_std',
  'cadence_stability',
  'avg_speed_kmh',
  'max_speed_kmh',
  'time_in_z1_min',
  'time_in_z2_min',
  'time_in_z3_min',
  'time_above_z3_min',
  'time_below_z1_min',
  'time_in_z2_pct',
  'time_in_z3_pct',
  'hr_drift_bpm',
  'summary',
] as const;

const DURATION_FIELDS = [
  'duration_min',
  'active_duration_min',
  'pause_total_min',
  'time_in_z1_min',
  'time_in_z2_min',
  'time_in_z3_min',
  'time_above_z3_min',
  'time_below_z1_min',
] as const;

export type SheetCell = string | number | boolean | null;
export type SheetRecord = Record<string, string | number | null>;

export type SheetInfo = {
  title: string;
  sheetId: number;
  index: number;
  rowCount?: number;
  columnCount?: number;
};

export type SpreadsheetMeta = {
  title: string;
  sheets: SheetInfo[];
};

function quoteSheet(name: string): string {
  return `'${name.replaceAll("'", "''")}'`;
}

function a1(sheet: string, range: string): string {
  return `${quoteSheet(sheet)}!${range}`;
}

export function columnLetter(column1Based: number): string {
  let n = column1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function normalizeHeader(row: SheetCell[]): string[] {
  return row.map((cell) => String(cell ?? '').trim().toLowerCase());
}

export async function getSpreadsheetMeta(spreadsheetId: string): Promise<SpreadsheetMeta> {
  const res = await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}` +
      '?fields=properties.title,sheets.properties',
  );
  const data = await res.json();
  const sheets: SheetInfo[] = (data.sheets ?? []).map((s: any) => ({
    title: s.properties.title,
    sheetId: s.properties.sheetId,
    index: s.properties.index,
    rowCount: s.properties.gridProperties?.rowCount,
    columnCount: s.properties.gridProperties?.columnCount,
  }));
  return { title: data.properties?.title ?? '', sheets };
}

export async function listSheets(spreadsheetId: string): Promise<SheetInfo[]> {
  return (await getSpreadsheetMeta(spreadsheetId)).sheets;
}

async function getValues(spreadsheetId: string, sheetName: string, range: string): Promise<SheetCell[][]> {
  const url =
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/` +
    `${encodeURIComponent(a1(sheetName, range))}` +
    '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER';
  const res = await googleFetch(url);
  const data = await res.json();
  return data.values ?? [];
}

export async function readSheetTable(
  spreadsheetId: string,
  sheetName: string,
): Promise<{ header: string[]; rows: SheetCell[][] }> {
  const values = await getValues(spreadsheetId, sheetName, 'A1:ZZ');
  return { header: normalizeHeader(values[0] ?? []), rows: values.slice(1) };
}

async function getHeader(spreadsheetId: string, sheetName: string): Promise<string[]> {
  const values = await getValues(spreadsheetId, sheetName, 'A1:ZZ1');
  return normalizeHeader(values[0] ?? []);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Поддерживает serial Google Sheets, ISO и DD.MM.YYYY. */
export function normalizeDateCell(value: SheetCell): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }

  const s = String(value ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad2(Number(m[2]))}-${pad2(Number(m[3]))}`;

  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[3]}-${pad2(Number(m[2]))}-${pad2(Number(m[1]))}`;
  return null;
}

/** Поддерживает числовую долю суток, HH:mm[:ss] и ISO datetime. */
export function normalizeTimeCell(value: SheetCell): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    let total = Math.round((value - Math.floor(value)) * 86_400) % 86_400;
    if (total < 0) total += 86_400;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  const s = String(value ?? '').trim();
  let m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) m = s.match(/[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;

  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3] ?? 0);
  if (h > 23 || min > 59 || sec > 59) return null;
  return `${pad2(h)}:${pad2(min)}:${pad2(sec)}`;
}

export function makeTrainingKey(date: string, startTime: string): string | null {
  const d = normalizeDateCell(date);
  const t = normalizeTimeCell(startTime);
  return d && t ? `${d} ${t}` : null;
}

function rowTrainingKey(header: string[], row: SheetCell[]): string | null {
  const dateIdx = header.indexOf('date');
  const timeIdx = header.indexOf('start_time');
  if (dateIdx < 0 || timeIdx < 0) return null;
  return makeTrainingKey(String(row[dateIdx] ?? ''), String(row[timeIdx] ?? ''));
}

function validateHeaders(header: string[], required: readonly string[]): void {
  if (required.includes('summary') && !header.includes('summary')) {
    throw new Error(
      'В листе нет столбца summary. Добавьте его вручную — без него запись в append/update запрещена.',
    );
  }
  const missing = required.filter((r) => !header.includes(r));
  if (missing.length) throw new Error(`В листе отсутствуют столбцы: ${missing.join(', ')}.`);
}

async function batchUpdateSpreadsheet(
  spreadsheetId: string,
  requests: unknown[],
): Promise<void> {
  await googleFetch(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
}

async function applyDurationFormat(
  spreadsheetId: string,
  sheet: SheetInfo,
): Promise<void> {
  const requests = DURATION_FIELDS.map((field) => {
    const idx = CANONICAL_HEADERS.indexOf(field);
    return {
      repeatCell: {
        range: {
          sheetId: sheet.sheetId,
          startRowIndex: 1,
          endRowIndex: sheet.rowCount ?? 1000,
          startColumnIndex: idx,
          endColumnIndex: idx + 1,
        },
        cell: {
          userEnteredFormat: {
            numberFormat: { type: 'TIME', pattern: '[h]:mm' },
          },
        },
        fields: 'userEnteredFormat.numberFormat',
      },
    };
  });

  await batchUpdateSpreadsheet(spreadsheetId, requests);
}

/**
 * Для separate_sheet: создать лист при необходимости; новый/пустой лист получает
 * канонический заголовок. Существующий заголовок не перезаписывается.
 */
export async function ensureSeparateSheet(
  spreadsheetId: string,
  sheetName: string,
): Promise<string[]> {
  let meta = await getSpreadsheetMeta(spreadsheetId);
  let info = meta.sheets.find((s) => s.title === sheetName);

  if (!info) {
    await batchUpdateSpreadsheet(spreadsheetId, [
      { addSheet: { properties: { title: sheetName, gridProperties: { columnCount: CANONICAL_HEADERS.length } } } },
    ]);
    meta = await getSpreadsheetMeta(spreadsheetId);
    info = meta.sheets.find((s) => s.title === sheetName);
    if (!info) throw new Error('Не удалось создать лист Google Sheets.');
  }

  if (info.columnCount != null && info.columnCount < CANONICAL_HEADERS.length) {
    await batchUpdateSpreadsheet(spreadsheetId, [
      {
        appendDimension: {
          sheetId: info.sheetId,
          dimension: 'COLUMNS',
          length: CANONICAL_HEADERS.length - info.columnCount,
        },
      },
    ]);
  }

  const table = await readSheetTable(spreadsheetId, sheetName);
  const hasHeader = table.header.some((h) => h !== '');
  const hasAnyData = table.rows.some((row) => row.some((cell) => String(cell ?? '').trim() !== ''));

  if (!hasHeader) {
    if (hasAnyData) {
      throw new Error('Лист не пуст, но его первая строка не содержит заголовков. Исправьте лист вручную.');
    }

    await googleFetch(
      `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/` +
        `${encodeURIComponent(a1(sheetName, `A1:${columnLetter(CANONICAL_HEADERS.length)}1`))}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [CANONICAL_HEADERS] }),
      },
    );

    // Формат времени не критичен для данных; ошибку форматирования не считаем фатальной.
    try {
      await applyDurationFormat(spreadsheetId, info);
    } catch {
      // Значения останутся корректными числами даже без формата.
    }

    return [...CANONICAL_HEADERS];
  }

  validateHeaders(table.header, CANONICAL_HEADERS);
  return table.header;
}

function rowInHeaderOrder(header: string[], record: SheetRecord): Array<string | number> {
  return header.map((name) => {
    const value = record[name];
    return value == null ? '' : value;
  });
}

export async function appendTrainingRow(
  spreadsheetId: string,
  sheetName: string,
  record: SheetRecord,
): Promise<void> {
  const header = await getHeader(spreadsheetId, sheetName);
  validateHeaders(header, CANONICAL_HEADERS);

  const values = rowInHeaderOrder(header, record);
  const range = a1(sheetName, `A:${columnLetter(header.length)}`);
  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/` +
      `${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [values] }),
    },
  );
}

export async function findTrainingRowNumbers(
  spreadsheetId: string,
  sheetName: string,
  date: string,
  startTime: string,
): Promise<number[]> {
  const target = makeTrainingKey(date, startTime);
  if (!target) throw new Error('Не удалось нормализовать ключ date + start_time.');

  const { header, rows } = await readSheetTable(spreadsheetId, sheetName);
  const result: number[] = [];
  rows.forEach((row, index) => {
    if (rowTrainingKey(header, row) === target) result.push(index + 2);
  });
  return result;
}

export async function updateTrainingRow(args: {
  spreadsheetId: string;
  sheetName: string;
  date: string;
  startTime: string;
  fields: SheetRecord;
  includeMetrics?: boolean;
}): Promise<number> {
  const { spreadsheetId, sheetName, date, startTime, fields, includeMetrics = false } = args;

  if ('date' in fields || 'start_time' in fields) {
    throw new Error('Ключевые поля date/start_time через update не меняются.');
  }
  if (!('summary' in fields)) throw new Error('Для update нужен столбец summary.');
  if (!includeMetrics) {
    for (const key of Object.keys(fields)) {
      if (key !== 'summary') {
        throw new Error(`Метрика ${key} передана без явного разрешения пересчёта метрик.`);
      }
    }
  }

  const { header, rows } = await readSheetTable(spreadsheetId, sheetName);
  validateHeaders(header, ['date', 'start_time', 'summary', ...Object.keys(fields)]);

  const targetKey = makeTrainingKey(date, startTime);
  if (!targetKey) throw new Error('Не удалось нормализовать ключ date + start_time.');

  const matches: number[] = [];
  rows.forEach((row, index) => {
    if (rowTrainingKey(header, row) === targetKey) matches.push(index + 2);
  });

  if (matches.length === 0) {
    throw new Error(
      `Строка ${date} ${startTime} не найдена. Выберите append/separate_sheet или проверьте формат даты в листе.`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `Найдено несколько строк с ключом ${date} ${startTime}: ${matches.join(', ')}. Запись отменена.`,
    );
  }

  const rowNumber = matches[0];
  const data = Object.entries(fields).map(([field, value]) => {
    const index = header.indexOf(field);
    if (index < 0) throw new Error(`В листе нет столбца ${field}.`);
    return {
      range: `${quoteSheet(sheetName)}!${columnLetter(index + 1)}${rowNumber}`,
      values: [[value ?? '']],
    };
  });

  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data }),
    },
  );

  return rowNumber;
}

export async function writeTraining(args: {
  mode: WriteMode;
  spreadsheetId: string;
  sheetName: string;
  separateSheetName: string;
  record: SheetRecord;
  includeMetricsOnUpdate: boolean;
}): Promise<{ targetSheet: string; rowNumber?: number }> {
  const { mode, spreadsheetId, sheetName, separateSheetName, record } = args;
  if (record.summary == null || String(record.summary).trim() === '') {
    throw new Error('Пустое AI-резюме: записывать нечего.');
  }

  if (mode === 'separate_sheet') {
    await ensureSeparateSheet(spreadsheetId, separateSheetName);
    await appendTrainingRow(spreadsheetId, separateSheetName, record);
    return { targetSheet: separateSheetName };
  }

  if (mode === 'append') {
    await appendTrainingRow(spreadsheetId, sheetName, record);
    return { targetSheet: sheetName };
  }

  const date = String(record.date ?? '');
  const startTime = String(record.start_time ?? '');
  const fields: SheetRecord = args.includeMetricsOnUpdate
    ? Object.fromEntries(
        Object.entries(record).filter(([key]) => key !== 'date' && key !== 'start_time'),
      )
    : { summary: record.summary };

  const rowNumber = await updateTrainingRow({
    spreadsheetId,
    sheetName,
    date,
    startTime,
    fields,
    includeMetrics: args.includeMetricsOnUpdate,
  });

  return { targetSheet: sheetName, rowNumber };
}
