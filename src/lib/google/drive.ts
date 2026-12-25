import { googleFetch } from '../googleFetch';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';

export type DriveCsvFile = {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
  size?: string;
};

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function commonListParams(): Record<string, string> {
  return {
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    corpora: 'allDrives',
  };
}

export async function findLatestCsv(folderId: string): Promise<DriveCsvFile> {
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({
      q: `'${escapeQueryValue(folderId)}' in parents and trashed = false and name contains '.csv'`,
      orderBy: 'createdTime desc',
      pageSize: '50',
      fields: 'files(id,name,mimeType,createdTime,size),nextPageToken',
      ...commonListParams(),
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await googleFetch(`${DRIVE_API}/files?${params}`);
    const data = await res.json();
    const files: DriveCsvFile[] = data.files ?? [];

    const csv = files.find(
      (f) =>
        /\.csv$/i.test(f.name) &&
        f.mimeType !== 'application/vnd.google-apps.spreadsheet' &&
        f.mimeType !== 'application/vnd.google-apps.folder',
    );
    if (csv) return csv;

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  throw new Error(
    'В выбранной папке не найден CSV. Проверьте, что Google Drive не сконвертировал файл в Google Таблицу.',
  );
}

export async function downloadCsv(fileId: string): Promise<string> {
  const res = await googleFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
  );
  const text = await res.text();
  return text.replace(/^\uFEFF/, '');
}

export async function findWahooArchiveFolders(): Promise<PickedFolder[]> {
  const params = new URLSearchParams({
    q: "mimeType = 'application/vnd.google-apps.folder' and name = 'Wahoo_Archive' and trashed = false",
    pageSize: '20',
    fields: 'files(id,name),nextPageToken',
    ...commonListParams(),
  });

  const res = await googleFetch(`${DRIVE_API}/files?${params}`);
  const data = await res.json();
  return (data.files ?? []).map((f: { id: string; name: string }) => ({
    id: f.id,
    name: f.name,
  }));
}

export type PickedFolder = {
  id: string;
  name: string;
};
