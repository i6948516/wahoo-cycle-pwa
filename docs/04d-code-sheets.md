# 4d. Код: запись в Google Sheets

Ниже — продолжение `src/lib/sheets.ts`. Функция `listSheets` из раздела 4a.4 находится в этом же модуле.

## 4d.1. Заголовок, A1-диапазоны, чтение

```ts
// src/lib/sheets.ts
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

type Cell = string | number | boolean | null;

const quoteSheet = (name: string) => `'${name.replaceAll("'", "''")}'`;
const a1 = (sheet: string, range: string) => `${quoteSheet(sheet)}!${range}`;

function columnLetter(column1Based: number): string {
  let n = column1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function normalizeHeader(row: Cell[]): string[] {
  // Позиции не фильтруем: индекс заголовка должен совпадать с индексом ячейки в строке.
  return row.map((cell) => String(cell ?? '').trim().toLowerCase());
}

async function getValues(
  spreadsheetId: string,
  sheetName: string,
  range: string,
): Promise<Cell[][]> {
  const url =
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/` +
    `${encodeURIComponent(a1(sheetName, range))}` +
    `?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`;

  const res = await googleFetch(url);
  const data = await res.json();
  return data.values ?? [];
}

async function getHeader(spreadsheetId: string, sheetName: string): Promise<string[]> {
  const values = await getValues(spreadsheetId, sheetName, 'A1:ZZ1');
  return normalizeHeader(values[0] ?? []);
}

async function getTable(
  spreadsheetId: string,
  sheetName: string,
): Promise<{ header: string[]; rows: Cell[][] }> {
  const values = await getValues(spreadsheetId, sheetName, 'A1:ZZ');
  return {
    header: normalizeHeader(values[0] ?? []),
    rows: values.slice(1),
  };
}
```

## 4d.2. Ключ `date + start_time`

```ts
// src/lib/sheets.ts (продолжение)
const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Поддерживаем:
 * - числовую дату Google Sheets (serial number);
 * - ISO-строку YYYY-MM-DD...;
 * - строку DD.MM.YYYY.
 * Для остальных текстовых форматов вернём null — запись в update будет заблокирована.
 */
function normalizeDateCell(value: Cell): string | null {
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

/** Время: числовая доля суток или строка HH:mm[:ss]. */
function normalizeTimeCell(value: Cell): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    let total = Math.round((value - Math.floor(value)) * 86_400) % 86_400;
    if (total < 0) total += 86_400;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  const m = String(value ?? '')
    .trim()
    .match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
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

function rowTrainingKey(header: string[], row: Cell[]): string | null {
  const dateIdx = header.indexOf('date');
  const timeIdx = header.indexOf('start_time');
  if (dateIdx < 0 || timeIdx < 0) return null;
  return makeTrainingKey(String(row[dateIdx] ?? ''), String(row[timeIdx] ?? ''));
}

export async function findTrainingRowNumbers(
  spreadsheetId: string,
  sheetName: string,
  date: string,
  startTime: string,
): Promise<number[]> {
  const target = makeTrainingKey(date, startTime);
  if (!target) throw new Error('Не удалось нормализовать ключ date + start_time');

  const { header, rows } = await getTable(spreadsheetId, sheetName);
  const result: number[] = [];
  rows.forEach((row, index) => {
    if (rowTrainingKey(header, row) === target) result.push(index + 2);
  });
  return result;
}
```

3. В `update` важно заранее проверить, что существующий лист реально хранит дату/время в одном из поддерживаемых форматов. Если формат окажется другим (например, текст `01/06/2025`), нужно либо расширить нормализатор, либо требовать ручное подтверждение; молчаливое «не найдено» не должно приводить к добавлению дубля.

## 4d.3. Заголовки и защита существующего листа

```ts
// src/lib/sheets.ts (продолжение)
function validateHeaders(header: string[], required: readonly string[]): void {
  if (required.includes('summary') && !header.includes('summary')) {
    throw new Error(
      'В листе нет столбца summary. Добавьте его вручную (или явной кнопкой PWA) — ' +
        'без него запись в append/update запрещена.',
    );
  }
  const missing = required.filter((r) => !header.includes(r));
  if (missing.length) {
    throw new Error(`В листе отсутствуют столбцы: ${missing.join(', ')}`);
  }
}

async function ensureSheetExists(spreadsheetId: string, sheetName: string): Promise<void> {
  const res = await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
  );
  const data = await res.json();
  const exists = (data.sheets ?? []).some(
    (s: { properties?: { title?: string } }) => s.properties?.title === sheetName,
  );
  if (exists) return;

  await googleFetch(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: sheetName } } }] }),
  });
}

/**
 * Для separate_sheet:
 * - создаёт лист, если его нет;
 * - если лист пуст — пишет канонический заголовок;
 * - существующий заголовок не перезаписывает и не меняет;
 * - если в существующем заголовке нет обязательных полей — бросает ошибку.
 */
export async function ensureSeparateSheet(
  spreadsheetId: string,
  sheetName: string,
): Promise<string[]> {
  await ensureSheetExists(spreadsheetId, sheetName);

  const { header, rows } = await getTable(spreadsheetId, sheetName);
  const hasAnyCells =
    header.some((h) => h !== '') ||
    rows.some((row) => row.some((cell) => String(cell ?? '').trim() !== ''));

  if (!header.some((h) => h !== '')) {
    if (hasAnyCells) {
      throw new Error(
        'Лист не пуст, но его первая строка не содержит заголовков. Исправьте лист вручную.',
      );
    }

    const lastColumn = columnLetter(CANONICAL_HEADERS.length);
    await googleFetch(
      `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/` +
        `${encodeURIComponent(a1(sheetName, `A1:${lastColumn}1`))}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [CANONICAL_HEADERS] }),
      },
    );
    return [...CANONICAL_HEADERS];
  }

  validateHeaders(header, CANONICAL_HEADERS);
  return header;
}
```

Структура существующего листа не меняется. Если в нём нет `summary`, PWA не дописывает его автоматически. Отдельная явная кнопка «Добавить заголовок summary» может быть добавлена в настройки/диагностику, но это должно быть действие пользователя с подтверждением.

## 4d.4. `append`

```ts
// src/lib/sheets.ts (продолжение)
function rowInHeaderOrder(
  header: string[],
  record: Record<string, string | number | null>,
): Array<string | number> {
  return header.map((name) => {
    const value = record[name];
    return value == null ? '' : value;
  });
}

export async function appendTrainingRow(
  spreadsheetId: string,
  sheetName: string,
  record: Record<string, string | number | null>,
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
```

- Заголовок может содержать дополнительные столбцы: они останутся пустыми.
- Если столбцы переставлены, значения всё равно попадут в правильные колонки, потому что строка формируется по заголовку.
- Перед вызовом `appendTrainingRow` оркестратор может вызвать `findTrainingRowNumbers`; при найденном дубле нужно спросить пользователя. Сама функция не делает скрытый upsert.

## 4d.5. `update` (только summary или summary + метрики)

```ts
// src/lib/sheets.ts (продолжение)
export async function updateTrainingRow(args: {
  spreadsheetId: string;
  sheetName: string;
  date: string;
  startTime: string;
  fields: Record<string, string | number | null>;
  /** По умолчанию false: меняем только summary, метрики не трогаем. */
  includeMetrics?: boolean;
}): Promise<number> {
  const { spreadsheetId, sheetName, date, startTime, fields, includeMetrics = false } = args;

  if ('date' in fields || 'start_time' in fields) {
    throw new Error('Ключевые поля date/start_time через updateTrainingRow не меняются');
  }
  if (!('summary' in fields)) {
    throw new Error('Для update нужен столбец summary');
  }
  if (!includeMetrics) {
    for (const key of Object.keys(fields)) {
      if (key !== 'summary') {
        throw new Error(`Метрика ${key} передана без includeMetrics=true`);
      }
    }
  }

  const { header, rows } = await getTable(spreadsheetId, sheetName);
  validateHeaders(header, ['date', 'start_time', 'summary', ...Object.keys(fields)]);

  const targetKey = makeTrainingKey(date, startTime);
  if (!targetKey) throw new Error('Не удалось нормализовать ключ date + start_time');

  const matches: number[] = [];
  rows.forEach((row, index) => {
    if (rowTrainingKey(header, row) === targetKey) matches.push(index + 2);
  });

  if (matches.length === 0) {
    throw new Error(
      `Строка ${date} ${startTime} не найдена. Выберите append/separate_sheet или проверьте формат даты.`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `Найдено несколько строк с ключом ${date} ${startTime}: ${matches.join(', ')}. Запись отменена.`,
    );
  }

  const rowNumber = matches[0];

  // Заранее проверяем все колонки, чтобы не начать запись частично.
  const data = Object.entries(fields).map(([field, value]) => {
    const index = header.indexOf(field);
    if (index < 0) throw new Error(`В листе нет столбца ${field}`);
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
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data,
      }),
    },
  );

  return rowNumber;
}
```

Пример вызова для режима `update`:

```ts
// Только summary — значение по умолчанию.
await updateTrainingRow({
  spreadsheetId,
  sheetName,
  date: sheetRow.date as string,
  startTime: sheetRow.start_time as string,
  fields: { summary: analysis.summary },
});

// summary + пересчитанные метрики (явно включено пользователем).
await updateTrainingRow({
  spreadsheetId,
  sheetName,
  date: sheetRow.date as string,
  startTime: sheetRow.start_time as string,
  fields: sheetRow, // record из metricsToSheetRow + summary
  includeMetrics: true,
});
```

## 4d.6. Маршрутизация режимов

```ts
// src/lib/writeTraining.ts
import { appendTrainingRow, ensureSeparateSheet, updateTrainingRow } from './sheets';

export async function writeTraining(args: {
  mode: 'separate_sheet' | 'append' | 'update';
  spreadsheetId: string;
  sheetName: string;            // выбранный лист для append/update
  separateSheetName: string;    // например, «Тренировки_AI»
  record: Record<string, string | number | null>;
  date: string;
  startTime: string;
  includeMetricsOnUpdate: boolean;
}): Promise<void> {
  const { mode, spreadsheetId, record, date, startTime } = args;

  if (mode === 'separate_sheet') {
    await ensureSeparateSheet(spreadsheetId, args.separateSheetName);
    await appendTrainingRow(spreadsheetId, args.separateSheetName, record);
    return;
  }

  if (mode === 'append') {
    await appendTrainingRow(spreadsheetId, args.sheetName, record);
    return;
  }

  await updateTrainingRow({
    spreadsheetId,
    sheetName: args.sheetName,
    date,
    startTime,
    fields: args.includeMetricsOnUpdate ? record : { summary: record.summary },
    includeMetrics: args.includeMetricsOnUpdate,
  });
}
```

## 4d.7. Лента: чтение и осторожная сортировка

Код чтения использует те же `getTable` и `makeTrainingKey`. Для ленты:

1. Прочитать `header` и `rows` целевого листа.
2. Оставить строки с непустым `summary` (и, при необходимости, показать остальные с пометкой).
3. Отсортировать по ключу `date + start_time` по убыванию, взять 20.
4. Для отображения длительностей либо использовать формат листа, либо преобразовать доли суток в минуты (`значение × 1440`) и отформатировать как `чч:мм`.

Для больших листов чтение `A1:ZZ` целиком избыточно; оптимизация — запросить `properties.gridProperties.rowCount`, затем последние N строк плюс заголовок. В MVP персонального журнала это не критично.

## 4d.8. Форматирование нового листа

После создания листа `Тренировки_AI` и записи заголовка рекомендуется применить формат `[h]:mm` к колонкам минут (и только к ним), чтобы доли суток выглядели как время. Это делает `spreadsheets.batchUpdate` с `repeatCell`/`userEnteredFormat.numberFormat`. Формат существующих листов PWA не меняет. Если форматирование не добавить, значения останутся корректными числами, но в новом листе будут выглядеть как десятичные дроби.
