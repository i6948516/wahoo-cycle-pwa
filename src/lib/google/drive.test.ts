import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../googleFetch', () => ({ googleFetch: vi.fn() }));

import { googleFetch } from '../googleFetch';
import { downloadCsv, findLatestCsv, findWahooArchiveFolders } from './drive';

const fetchMock = vi.mocked(googleFetch);

function jsonResponse(body: unknown): Response {
  return { json: async () => body } as unknown as Response;
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe('Drive service', () => {
  it('finds the latest CSV, excluding converted Google Sheets, and sends the right query', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        files: [
          {
            id: 'sheet-id',
            name: 'latest.csv',
            mimeType: 'application/vnd.google-apps.spreadsheet',
            createdTime: '2026-01-16T10:00:00Z',
          },
          {
            id: 'csv-id',
            name: 'latest.csv',
            mimeType: 'text/csv',
            createdTime: '2026-01-15T10:00:00Z',
            size: '12345',
          },
        ],
      }),
    );

    const file = await findLatestCsv('folder-1');
    expect(file.id).toBe('csv-id');

    const [url] = fetchMock.mock.calls[0] as [string];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/drive/v3/files');
    expect(parsed.searchParams.get('orderBy')).toBe('createdTime desc');
    expect(parsed.searchParams.get('q')).toContain("'folder-1' in parents");
    expect(parsed.searchParams.get('q')).toContain("name contains '.csv'");
    expect(parsed.searchParams.get('supportsAllDrives')).toBe('true');
    expect(parsed.searchParams.get('corpora')).toBe('allDrives');
  });

  it('reports an error when only Google Sheets or no files exist', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        files: [
          {
            id: 'sheet-id',
            name: 'converted.csv',
            mimeType: 'application/vnd.google-apps.spreadsheet',
            createdTime: '2026-01-16T10:00:00Z',
          },
        ],
      }),
    );

    await expect(findLatestCsv('folder-1')).rejects.toThrow(/Google Таблицу/);
  });

  it('downloads CSV as text and strips BOM', async () => {
    fetchMock.mockResolvedValue({
      text: async () => '\uFEFFtimestamp,heart_rate\n2026-01-15T07:30:00Z,120\n',
    } as unknown as Response);

    const text = await downloadCsv('csv-id');
    expect(text.startsWith('timestamp')).toBe(true);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('/files/csv-id?alt=media&supportsAllDrives=true');
  });

  it('searches folders named Wahoo_Archive', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ files: [{ id: 'f1', name: 'Wahoo_Archive' }] }),
    );
    const folders = await findWahooArchiveFolders();
    expect(folders).toEqual([{ id: 'f1', name: 'Wahoo_Archive' }]);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(new URL(url).searchParams.get('q')).toContain("name = 'Wahoo_Archive'");
  });
});
