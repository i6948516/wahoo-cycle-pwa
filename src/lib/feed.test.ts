import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./googleFetch', () => ({ googleFetch: vi.fn() }));

import { googleFetch } from './googleFetch';
import { loadFeed } from './feed';

const fetchMock = vi.mocked(googleFetch);

function jsonResponse(body: unknown): Response {
  return { json: async () => body } as unknown as Response;
}

const meta = {
  properties: { title: 'Тренировки' },
  sheets: [
    { properties: { sheetId: 1, title: 'Тренировки_AI', index: 0, gridProperties: { rowCount: 100, columnCount: 26 } } },
  ],
};

const header = ['date', 'start_time', 'duration_min', 'summary'];
const serialDate = (Date.UTC(2026, 0, 17) - Date.UTC(1899, 11, 30)) / 86_400_000;
const serialTime = (10 * 3600 + 30 * 60) / 86_400;

beforeEach(() => {
  fetchMock.mockReset();
});

describe('loadFeed', () => {
  it('reads rows, normalizes serial dates and sorts newest first with a limit', async () => {
    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/values/')) {
        return jsonResponse({
          values: [
            header,
            ['2026-01-15', '10:30:00', 0.0417, 'older'],
            ['2026-01-16', '09:00:00', 0.0417, 'newer'],
            [serialDate, serialTime, 0.0417, 'newest'],
          ],
        });
      }
      return jsonResponse(meta);
    });

    const result = await loadFeed('spreadsheet-1', 'Тренировки_AI', 2);
    expect(result.missingSheet).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].summary).toBe('newest');
    expect(result.rows[0].date).toBe('2026-01-17');
    expect(result.rows[0].startTime).toBe('10:30:00');
    expect(result.rows[1].summary).toBe('newer');
    expect(result.spreadsheetTitle).toBe('Тренировки');
  });

  it('returns missingSheet for an absent tab without reading values', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ...meta, sheets: [] }));
    const result = await loadFeed('spreadsheet-1', 'Тренировки_AI');
    expect(result.missingSheet).toBe(true);
    expect(result.rows).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
