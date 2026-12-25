import { getAccessToken } from './auth';
import { GOOGLE_API_KEY, GOOGLE_PROJECT_NUMBER, isPickerConfigured } from './config';
import { loadPickerApi } from './scripts';

export type PickedDriveItem = {
  id: string;
  name: string;
};

export async function pickDriveItem(kind: 'folder' | 'spreadsheet'): Promise<PickedDriveItem | null> {
  if (!isPickerConfigured()) {
    throw new Error(
      'Google Picker не настроен. Заполните VITE_GOOGLE_API_KEY и VITE_GOOGLE_PROJECT_NUMBER в .env.local или укажите ID вручную.',
    );
  }

  const token = await getAccessToken();
  await loadPickerApi();

  const picker = window.google?.picker;
  if (!picker) throw new Error('Google Picker недоступен.');

  const view =
    kind === 'folder'
      ? new picker.DocsView(picker.ViewId.FOLDERS)
          .setIncludeFolders(true)
          .setSelectFolderEnabled(true)
      : new picker.DocsView(picker.ViewId.SPREADSHEETS).setMimeTypes(
          'application/vnd.google-apps.spreadsheet',
        );

  // Общие диски (Shared Drives) видны Picker только при явном включении.
  try {
    if (typeof view.setEnableDrives === 'function') view.setEnableDrives(true);
  } catch {
    // Старая версия Picker может не знать метод; обычные папки продолжат работать.
  }

  return new Promise<PickedDriveItem | null>((resolve) => {
    let settled = false;
    const finish = (value: PickedDriveItem | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const builder = new picker.PickerBuilder()
      .setAppId(GOOGLE_PROJECT_NUMBER)
      .setDeveloperKey(GOOGLE_API_KEY)
      .setOAuthToken(token)
      .setOrigin(window.location.origin)
      .setLocale('ru')
      .addView(view);

    if (picker.Feature?.SUPPORT_DRIVES) {
      builder.enableFeature(picker.Feature.SUPPORT_DRIVES);
    }

    builder
      .setCallback((data: any) => {
        const action = data?.action ?? data?.[picker.Response?.ACTION];
        const picked = action === picker.Action.PICKED || action === 'picked';
        const canceled = action === picker.Action.CANCEL || action === 'cancel';

        if (canceled) return finish(null);
        if (!picked) return;

        const docs = data?.docs ?? data?.[picker.Response?.DOCUMENTS] ?? [];
        const doc = docs[0];
        finish(doc ? { id: doc.id, name: doc.name } : null);
      })
      .build()
      .setVisible(true);
  });
}
