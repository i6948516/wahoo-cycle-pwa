import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./googleFetch', () => ({ googleFetch: vi.fn() }));

import { googleFetch } from './googleFetch';
import {
  CANONICAL_HEADERS,
  appendTrainingRow,
  columnLetter,
  ensureSeparateSheet,
  makeTrainingKey,
  normalizeDateCell,
  normalizeTimeCell,
  updateTrainingRow,
} from './sheets';

const fetchMock = vi.mocked(googleFetch);

function jsonResponse(body: unknown): Response {
  return { json: async () => body } as unknown as Response;
}

const SHEET = 'Тренировки';
const ID = 'spreadsheet-1';

function tableWith(rows: unknown[][]): unknown[][] {
  return [[...CANONICAL_HEADERS], ...rows];
}

function rowWith(date: string, time: string, summary = ''): unknown[] {
  return CANONICAL_HEADERS.map((h) => {
    if (h === 'date') return date;
    if (h === 'start_time') return time;
    if (h === 'summary') return summary;
    return '';
  });
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe('sheets helpers', () => {
  it('maps column numbers to letters', () => {
    expect(columnLetter(1)).toBe('A');
    expect(columnLetter(25)).toBe('Y');
    expect(columnLetter(26)).toBe('Z');
    expect(columnLetter(27)).toBe('AA');
  });

  it('normalizes date/time formats and serial numbers', () => {
    const serialDate = (Date.UTC(2026, 0, 15) - Date.UTC(1899, 11, 30)) / 86_400_000;
    const serialTime = (10 * 3600 + 30 * 60) / 86_400;
    expect(normalizeDateCell(serialDate)).toBe('2026-01-15');
    expect(normalizeTimeCell(serialTime)).toBe('10:30:00');
    expect(makeTrainingKey('15.01.2026', '10:30')).toBe(
      makeTrainingKey('2026-01-15', '10:30:00'),
    );
  });
});

describe('updateTrainingRow', () => {
  it('updates only the summary cell', async () => {
    const values = tableWith([
      rowWith('2026-01-15', '10:30:00', 'old'),
      rowWith('2026-01-16', '09:00:00', 'other'),
    ]);

    fetchMock.mockImplementation(async (_url, init) => {
      if (!init?.method) return jsonResponse({ values });
      return jsonResponse({});
    });

    const rowNumber = await updateTrainingRow({
      spreadsheetId: ID,
      sheetName: SHEET,
      date: '2026-01-15',
      startTime: '10:30:00',
      fields: { summary: 'new summary' },
    });

    expect(rowNumber).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain('/values:batchUpdate');
    const body = JSON.parse(String(init.body));
    expect(body.valueInputOption).toBe('RAW');
    expect(body.data).toHaveLength(1);
    expect(body.data[0].range).toBe(`'${SHEET}'!Y2`);
    expect(body.data[0].values).toEqual([['new summary']]);
  });

  it('refuses to update when two rows share the key', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        values: tableWith([
          rowWith('2026-01-15', '10:30:00', 'a'),
          rowWith('2026-01-15', '10:30:00', 'b'),
        ]),
      }),
    );

    await expect(
      updateTrainingRow({
        spreadsheetId: ID,
        sheetName: SHEET,
        date: '2026-01-15',
        startTime: '10:30:00',
        fields: { summary: 'new' },
      }),
    ).rejects.toThrow(/Найдено несколько строк/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses metric fields unless includeMetrics is explicitly true', async () => {
    await expect(
      updateTrainingRow({
        spreadsheetId: ID,
        sheetName: SHEET,
        date: '2026-01-15',
        startTime: '10:30:00',
        fields: { summary: 'new', avg_hr: 140 },
      }),
    ).rejects.toThrow(/без явного разрешения/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('appendTrainingRow', () => {
  it('blocks append when summary column is missing', async () => {
    const headerWithoutSummary = CANONICAL_HEADERS.filter((h) => h !== 'summary');
    fetchMock.mockResolvedValue(jsonResponse({ values: [headerWithoutSummary] }));

    await expect(
      appendTrainingRow(ID, SHEET, { summary: 'x', date: '2026-01-15', start_time: '10:30:00' }),
    ).rejects.toThrow(/summary/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('appends values in header order with RAW', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      if (!init?.method) return jsonResponse({ values: [CANONICAL_HEADERS] });
      return jsonResponse({});
    });

    await appendTrainingRow(ID, SHEET, {
      date: '2026-01-15',
      start_time: '10:30:00',
      pause_count: 1,
      summary: 'Готово',
    });

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS');
    const body = JSON.parse(String(init.body));
    expect(body.values[0]).toHaveLength(CANONICAL_HEADERS.length);
    expect(body.values[0][0]).toBe('2026-01-15');
    expect(body.values[0][CANONICAL_HEADERS.indexOf('summary')]).toBe('Готово');
  });
});

describe('ensureSeparateSheet', () => {
  it('writes the canonical header only for an empty sheet', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    fetchMock.mockImplementation(async (url, init) => {
      calls.push({ url, init });
      if (url.includes('/values/') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ values: [] });
      }
      if (url.includes('fields=') && !url.includes('/values/')) {
        return jsonResponse({
          properties: { title: 'T' },
          sheets: [
            {
              properties: {
                sheetId: 11,
                title: 'Тренировки_AI',
                index: 0,
                gridProperties: { rowCount: 1000, columnCount: 25 },
              },
            },
          ],
        });
      }
      return jsonResponse({});
    });

    const header = await ensureSeparateSheet(ID, 'Тренировки_AI');
    expect(header).toEqual([...CANONICAL_HEADERS]);

    const put = calls.find((c) => c.init?.method === 'PUT');
    expect(put).toBeTruthy();
    const body = JSON.parse(String(put?.init?.body));
    expect(body.values[0]).toEqual([...CANONICAL_HEADERS]);

    const formatCalls = calls.filter((c) => c.url.includes(':batchUpdate'));
    expect(formatCalls.length).toBeGreaterThan(0);
  });

  it('does not overwrite an existing header without summary', async () => {
    const headerWithoutSummary = CANONICAL_HEADERS.filter((h) => h !== 'summary');
    const calls: string[] = [];
    fetchMock.mockImplementation(async (url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.includes('fields=') && !url.includes('/values/')) {
        return jsonResponse({
          properties: { title: 'T' },
          sheets: [
            {
              properties: {
                sheetId: 11,
                title: 'Тренировки_AI',
                index: 0,
                gridProperties: { rowCount: 100, columnCount: 25 },
              },
            },
          ],
        });
      }
      if (url.includes('/values/')) return jsonResponse({ values: [headerWithoutSummary] });
      return jsonResponse({});
    });

    await expect(ensureSeparateSheet(ID, 'Тренировки_AI')).rejects.toThrow(/summary/);
    expect(calls.some((c) => c.startsWith('PUT'))).toBe(false);
    expect(calls.some((c) => c.includes(':batchUpdate'))).toBe(false);
  });
});
