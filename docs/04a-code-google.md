# 4a. Код: OAuth, Google Picker, Drive

Фрагменты — **референсные**, не готовый модуль. Они показывают контракт и ключевые решения; в реальном проекте нужно добавить обработку состояний загрузки, UI-ошибки и типы для Google-скриптов.

`index.html` должен подключить GIS и API-лоадер Google:

```html
<script src="https://accounts.google.com/gsi/client" async defer></script>
<script src="https://apis.google.com/js/api.js"></script>
```

```env
# .env.local
VITE_GOOGLE_CLIENT_ID=...
VITE_GOOGLE_API_KEY=...
VITE_GOOGLE_PROJECT_NUMBER=...
```

## 4a.1. GIS token client и access token в памяти

```ts
// src/lib/auth.ts
declare const google: any;

const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
];

export class AuthRequiredError extends Error {
  constructor(message = 'Требуется авторизация Google') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

let tokenClient: any | null = null;
let accessToken: { value: string; expiresAt: number } | null = null;
let pending: Promise<string> | null = null;

function getTokenClient() {
  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID,
      scope: SCOPES.join(' '),
      callback: () => {}, // реальный callback устанавливается в requestToken()
    });
  }
  return tokenClient;
}

function requestToken(prompt: '' | 'consent'): Promise<string> {
  if (pending) return pending;
  const client = getTokenClient();

  pending = new Promise<string>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      pending = null;
      fn();
    };

    client.callback = (r: TokenResponse) => {
      if (r.error || !r.access_token) {
        finish(() => reject(new AuthRequiredError(r.error_description || r.error || 'OAuth error')));
        return;
      }
      const value = r.access_token;
      accessToken = {
        value,
        expiresAt: Date.now() + Number(r.expires_in ?? 3600) * 1000,
      };
      finish(() => resolve(value));
    };

    // GIS может сообщать об ошибке через error_callback
    client.error_callback = (e: { type?: string; message?: string }) => {
      finish(() => reject(new AuthRequiredError(e?.message || e?.type || 'OAuth error')));
    };

    try {
      client.requestAccessToken({ prompt });
    } catch (e) {
      finish(() => reject(e instanceof Error ? e : new Error(String(e))));
    }
  });

  return pending;
}

/** Явное действие пользователя «Подключить Google». */
export async function signIn(): Promise<string> {
  if (accessToken && accessToken.expiresAt > Date.now() + 30_000) {
    return accessToken.value;
  }
  return requestToken('consent');
}

/**
 * Для фоновых вызовов API.
 * interactive=true — только из обработчика клика пользователя.
 */
export async function getAccessToken(interactive = false): Promise<string> {
  if (accessToken && accessToken.expiresAt > Date.now() + 60_000) {
    return accessToken.value;
  }
  if (interactive) {
    return requestToken('consent');
  }

  // Попытка неинтерактивного обновления. GIS может потребовать жест пользователя.
  try {
    return await requestToken('');
  } catch {
    accessToken = null;
    throw new AuthRequiredError('Сессия Google истекла — подключите аккаунт снова');
  }
}

export function invalidateAccessToken() {
  accessToken = null;
}

export function signOut() {
  if (accessToken) {
    try {
      google.accounts.oauth2.revoke(accessToken.value, () => {});
    } catch {
      // revoke — best effort
    }
  }
  accessToken = null;
}
```

Важно: **не** сохраняйте `accessToken` в `localStorage`. После перезагрузки страницы его нет; это нормальное поведение token model.

## 4a.2. `googleFetch`: Bearer-токен и один повтор после 401

```ts
// src/lib/googleFetch.ts
import { getAccessToken, invalidateAccessToken } from './auth';

export class GoogleApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'GoogleApiError';
  }
}

async function toGoogleError(res: Response): Promise<GoogleApiError> {
  let message = res.statusText || `HTTP ${res.status}`;
  try {
    const data = await res.json();
    message = data?.error?.message || message;
  } catch {
    // тело может быть не JSON
  }
  return new GoogleApiError(res.status, message);
}

export async function googleFetch(
  url: string,
  init: RequestInit = {},
  allowRetry = true,
): Promise<Response> {
  const accessToken = await getAccessToken(false);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);

  const res = await fetch(url, { ...init, headers });

  if (res.status === 401 && allowRetry) {
    invalidateAccessToken();
    return googleFetch(url, init, false);
  }

  if (!res.ok) {
    throw await toGoogleError(res);
  }
  return res;
}
```

UI должен перехватывать `AuthRequiredError` и показывать кнопку «Подключить Google». При 403 стоит показать отдельное сообщение о правах доступа.

## 4a.3. Google Picker: папка и таблица

```ts
// src/lib/picker.ts
import { getAccessToken } from './auth';

declare const gapi: any;

const PICKER_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY;
const PROJECT_NUMBER = import.meta.env.VITE_GOOGLE_PROJECT_NUMBER;

let pickerLoaded: Promise<void> | null = null;

function loadPicker(): Promise<void> {
  if (!pickerLoaded) {
    pickerLoaded = new Promise<void>((resolve, reject) => {
      gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Picker не загрузился')),
      });
    });
  }
  return pickerLoaded;
}

export type PickedItem = { id: string; name: string };

/**
 * Требует уже выполненного входа: не смешиваем OAuth-popup и Picker в одном жесте.
 */
export async function pickDriveItem(kind: 'folder' | 'spreadsheet'): Promise<PickedItem | null> {
  const token = await getAccessToken(false);

  await loadPicker();
  const picker = (window as any).google.picker;

  const view =
    kind === 'folder'
      ? new picker.DocsView(picker.ViewId.FOLDERS)
          .setIncludeFolders(true)
          .setSelectFolderEnabled(true)
      : new picker.DocsView(picker.ViewId.SPREADSHEETS).setMimeTypes(
          'application/vnd.google-apps.spreadsheet',
        );

  return new Promise<PickedItem | null>((resolve) => {
    let settled = false;
    const finish = (value: PickedItem | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const builder = new picker.PickerBuilder()
      .setAppId(PROJECT_NUMBER)
      .setDeveloperKey(PICKER_API_KEY)
      .setOAuthToken(token)
      .setOrigin(window.location.origin)
      .setLocale('ru')
      .addView(view)
      .setCallback((data: any) => {
        // Поддерживаем современный и старый формат callback.
        const action = data?.action ?? data?.[picker.Response.ACTION];
        const picked = action === picker.Action.PICKED || action === 'picked';
        const canceled = action === picker.Action.CANCEL || action === 'cancel';

        if (canceled) return finish(null);
        if (!picked) return;

        const docs = data?.docs ?? data?.[picker.Response.DOCUMENTS] ?? [];
        const doc = docs[0];
        finish(doc ? { id: doc.id, name: doc.name } : null);
      });

    builder.build().setVisible(true);
  });
}
```

Для Picker должны быть включены Drive API, Sheets API и Google Picker API. OAuth client ID должен быть типа Web application с разрешённым JavaScript origin. API key ограничивается Google Picker API и списком HTTP referrer: origin PWA **и** `https://docs.google.com/*` — Picker рендерится в iframe на `docs.google.com`; без этого разработчики Google возвращают ошибку `API developer key is invalid`. Это ограничение нужно проверить в Google Cloud Console до первого запуска.

## 4a.4. Список листов выбранной таблицы

Picker выбирает **таблицу**, но не отдельный лист. Лист выбирается через Sheets API.

```ts
// src/lib/sheets.ts (часть)
import { googleFetch } from './googleFetch';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

export type SheetInfo = {
  title: string;
  sheetId: number;
  index: number;
  rowCount?: number;
};

export async function listSheets(spreadsheetId: string): Promise<SheetInfo[]> {
  const res = await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}` +
      `?fields=sheets(properties(sheetId,title,index,gridProperties(rowCount)))`,
  );
  const data = await res.json();
  return (data.sheets ?? []).map((s: any) => ({
    title: s.properties.title,
    sheetId: s.properties.sheetId,
    index: s.properties.index,
    rowCount: s.properties.gridProperties?.rowCount,
  }));
}
```

## 4a.5. Папка `Wahoo_Archive` по умолчанию

ID не хардкодится. При первом запуске можно предложить найти папки по имени; если кандидат один — предвыбрать, если несколько — показать список и открыть Picker.

```ts
// src/lib/drive.ts (часть)
import { googleFetch } from './googleFetch';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';

export type FolderCandidate = { id: string; name: string };

export async function findWahooArchiveFolders(): Promise<FolderCandidate[]> {
  const q =
    "mimeType = 'application/vnd.google-apps.folder' and " +
    "name = 'Wahoo_Archive' and trashed = false";

  const params = new URLSearchParams({
    q,
    pageSize: '20',
    fields: 'files(id,name,driveId),nextPageToken',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await googleFetch(`${DRIVE_API}/files?${params}`);
  const data = await res.json();
  return (data.files ?? []).map((f: any) => ({ id: f.id, name: f.name }));
}
```

Если найдено несколько папок с одинаковым именем (включая Shared Drives), автоматический выбор недопустим — пользователь должен выбрать конкретную.

## 4a.6. Последний CSV в папке и его скачивание

```ts
// src/lib/drive.ts (продолжение)
export type DriveCsv = {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
  size?: string;
};

export async function findLatestCsv(folderId: string): Promise<DriveCsv> {
  const params = new URLSearchParams({
    q: `'${folderId}' in parents and trashed = false and name contains '.csv'`,
    orderBy: 'createdTime desc',
    pageSize: '50',
    fields: 'files(id,name,mimeType,createdTime,size)',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await googleFetch(`${DRIVE_API}/files?${params}`);
  const data = await res.json();
  const files: DriveCsv[] = data.files ?? [];

  const csv = files.find(
    (f) =>
      /\.csv$/i.test(f.name) &&
      f.mimeType !== 'application/vnd.google-apps.spreadsheet' &&
      f.mimeType !== 'application/vnd.google-apps.folder',
  );

  if (!csv) {
    throw new Error(
      'В выбранной папке не найден CSV. Проверьте, что Google Drive не сконвертировал файл в Google Таблицу.',
    );
  }
  return csv;
}

export async function downloadCsv(fileId: string): Promise<string> {
  const res = await googleFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
  );
  const text = await res.text();
  return text.replace(/^\uFEFF/, ''); // BOM
}
```

Замечания:

- `orderBy=createdTime desc` — буквальное требование. Если файл перезалили, у него новый `createdTime`, и это будет «последний» CSV.
- Для больших папок сортировка и фильтр делаются на стороне Drive; JS-фильтр нужен для страховки от не-CSV с похожим именем.
- Если в папке только Google Sheets, PWA не пытается «экспортировать» их как CSV: это другой формат и другой источник.
- Ручная загрузка (`File.text()`) идёт в тот же CSV-парсер и не требует Drive.
