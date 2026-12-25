import { useState, type ReactNode } from 'react';
import type { AppSettings, DataSettings, GoogleSettings, HrZones, LlmProvider } from '../lib/types';
import {
  LLM_DEFAULTS,
  sanitizeSettings,
  setActiveLlmProvider,
  validateSettings,
} from '../lib/settings';
import { pickDriveItem } from '../lib/google/picker';
import { findWahooArchiveFolders, type PickedFolder } from '../lib/google/drive';
import { getSpreadsheetMeta, type SheetInfo } from '../lib/sheets';
import { isGoogleConfigured, isPickerConfigured } from '../lib/google/config';
import { signOut } from '../lib/google/auth';
import { useAuth } from '../hooks/useAuth';
import { testLlmConnection } from '../lib/llm/factory';
import { errorMessage } from '../lib/errors';
import { Icon } from '../components/Icons';

type Props = {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
};

type TestState = { kind: 'ok' | 'error'; text: string } | null;

const TIMEZONES = [
  'Europe/Moscow',
  'Europe/Berlin',
  'Europe/London',
  'Asia/Almaty',
  'Asia/Yekaterinburg',
  'UTC',
];

const SPEED_UNITS: Array<{ value: DataSettings['speedUnit']; label: string }> = [
  { value: 'm/s', label: 'м/с' },
  { value: 'km/h', label: 'км/ч' },
];

const DISTANCE_UNITS: Array<{ value: DataSettings['distanceUnit']; label: string }> = [
  { value: 'm', label: 'метры' },
  { value: 'km', label: 'километры' },
];

function extractSpreadsheetId(value: string): string {
  const s = value.trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : s;
}

function extractFolderId(value: string): string {
  const s = value.trim();
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : s;
}

function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

function InfoBox({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warning' }) {
  return (
    <div className={`info-box info-box-${tone}`}>
      <Icon name={tone === 'warning' ? 'alert' : 'info'} size={17} />
      <div>{children}</div>
    </div>
  );
}

export function SettingsPage({ settings, onSave }: Props) {
  const auth = useAuth();
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(settings));
  const [sheets, setSheets] = useState<SheetInfo[]>([]);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [sheetsError, setSheetsError] = useState<string | null>(null);
  const [folderCandidates, setFolderCandidates] = useState<PickedFolder[]>([]);
  const [folderBusy, setFolderBusy] = useState<'picker' | 'search' | null>(null);
  const [pickerBusy, setPickerBusy] = useState<'folder' | 'spreadsheet' | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testState, setTestState] = useState<TestState>(null);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const pickerReady = isPickerConfigured();

  function patchDraft(updater: (prev: AppSettings) => AppSettings): void {
    setDraft((prev) => updater(prev));
    setSaveNotice(null);
    setSaveErrors([]);
  }

  function patchGoogle(patch: Partial<GoogleSettings>): void {
    patchDraft((p) => ({ ...p, google: { ...p.google, ...patch } }));
  }

  function patchData(patch: Partial<DataSettings>): void {
    patchDraft((p) => ({ ...p, data: { ...p.data, ...patch } }));
  }

  function patchZone(key: keyof HrZones, value: number): void {
    patchDraft((p) => ({ ...p, data: { ...p.data, hrZones: { ...p.data.hrZones, [key]: value } } }));
  }

  function patchLlm(patch: Partial<AppSettings['llm']>): void {
    setTestState(null);
    patchDraft((p) => ({ ...p, llm: { ...p.llm, ...patch } }));
  }

  async function handlePickFolder(): Promise<void> {
    setFolderBusy('picker');
    try {
      const item = await pickDriveItem('folder');
      if (item) {
        patchGoogle({ folderId: item.id, folderName: item.name });
        setFolderCandidates([]);
        setFolderBusy(null);
      }
    } catch (e) {
      setFoldersError(errorMessage(e));
    } finally {
      setFolderBusy(null);
    }
  }

  // Ошибка выбора папки показывается в alert под блоком папки.
  const [foldersError, setFoldersError] = useState<string | null>(null);

  async function handleSearchArchive(): Promise<void> {
    setFolderBusy('search');
    setFoldersError(null);
    try {
      const folders = await findWahooArchiveFolders();
      if (folders.length === 0) {
        setFolderCandidates([]);
        setFoldersError('Папка Wahoo_Archive не найдена. Выберите папку через Picker или введите ID вручную.');
      } else if (folders.length === 1) {
        patchGoogle({ folderId: folders[0].id, folderName: folders[0].name });
        setFolderCandidates([]);
      } else {
        setFolderCandidates(folders);
      }
    } catch (e) {
      setFoldersError(errorMessage(e));
    } finally {
      setFolderBusy(null);
    }
  }

  async function loadSheets(spreadsheetId: string): Promise<void> {
    const id = extractSpreadsheetId(spreadsheetId);
    if (!id) {
      setSheetsError('Укажите ID таблицы.');
      return;
    }
    if (auth.status !== 'authorized') {
      setSheetsError('Подключите Google, чтобы загрузить список листов.');
      return;
    }

    setSheetsLoading(true);
    setSheetsError(null);
    try {
      const meta = await getSpreadsheetMeta(id);
      setSheets(meta.sheets);
      patchDraft((p) => {
        const keepSheet = p.google.sheetName && meta.sheets.some((s) => s.title === p.google.sheetName);
        return {
          ...p,
          google: {
            ...p.google,
            spreadsheetId: id,
            spreadsheetName:
              p.google.spreadsheetId === id && p.google.spreadsheetName
                ? p.google.spreadsheetName
                : meta.title,
            sheetName: keepSheet ? p.google.sheetName : (meta.sheets[0]?.title ?? ''),
          },
        };
      });
    } catch (e) {
      setSheets([]);
      setSheetsError(errorMessage(e));
    } finally {
      setSheetsLoading(false);
    }
  }

  async function handlePickSpreadsheet(): Promise<void> {
    setPickerBusy('spreadsheet');
    try {
      const item = await pickDriveItem('spreadsheet');
      if (item) {
        patchGoogle({ spreadsheetId: item.id, spreadsheetName: item.name });
        await loadSheets(item.id);
      }
    } catch (e) {
      setSheetsError(errorMessage(e));
    } finally {
      setPickerBusy(null);
    }
  }

  async function handleTestConnection(): Promise<void> {
    setTesting(true);
    setTestState(null);
    try {
      const result = await testLlmConnection(draft.llm);
      setTestState({ kind: 'ok', text: `Соединение установлено · ${result.latencyMs} мс` });
    } catch (e) {
      setTestState({ kind: 'error', text: errorMessage(e) });
    } finally {
      setTesting(false);
    }
  }

  function handleSave(): void {
    const normalized = sanitizeSettings({
      ...draft,
      google: {
        ...draft.google,
        folderId: extractFolderId(draft.google.folderId),
        spreadsheetId: extractSpreadsheetId(draft.google.spreadsheetId),
      },
    });
    const errors = validateSettings(normalized);
    if (errors.length) {
      setSaveErrors(errors);
      setSaveNotice(null);
      return;
    }
    try {
      onSave(normalized);
      setDraft(normalized);
      setSaveErrors([]);
      setSaveNotice('Настройки сохранены на этом устройстве.');
    } catch (e) {
      setSaveErrors([errorMessage(e)]);
      setSaveNotice(null);
    }
  }

  function handleReset(): void {
    setDraft(structuredClone(settings));
    setSaveErrors([]);
    setSaveNotice('Несохранённые изменения сброшены.');
    setTestState(null);
  }

  const sheetOptions = sheets.length
    ? sheets.map((s) => s.title)
    : draft.google.sheetName
      ? [draft.google.sheetName]
      : [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Icon name="sliders" size={14} />
            Настройки
          </div>
          <h1>Подключение и параметры расчёта</h1>
          <p className="lead">
            Папка, таблица, лист и режим записи настраиваются здесь. OAuth-токен живёт только в памяти
            вкладки, а настройки и ключ LLM хранятся в localStorage.
          </p>
        </div>
      </div>

      {!isGoogleConfigured() && (
        <InfoBox tone="warning">
          Google Cloud не настроен: в <code>.env.local</code> не задан <code>VITE_GOOGLE_CLIENT_ID</code>. Без
          этого работают только ручная загрузка CSV и LLM-анализ, но не Drive и Sheets. Инструкция — в{' '}
          <code>docs/06-google-cloud-setup.md</code>.
        </InfoBox>
      )}

      <div className="settings-grid">
        <section className="card">
          <div className="card-head">
            <div className="card-title-group">
              <span className="icon-badge icon-badge-teal">
                <Icon name="cloud" size={20} />
              </span>
              <div>
                <h2>Google Drive и Google Sheets</h2>
                <p className="card-sub">Куда читать CSV и куда записывать результат.</p>
              </div>
            </div>
            {auth.status === 'authorized' && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => signOut()}
                title="Отозвать токен в этой вкладке"
              >
                Отключить Google
              </button>
            )}
          </div>

          {auth.status !== 'authorized' && (
            <InfoBox>
              Подключите Google кнопкой в шапке. Для чтения папки нужен scope{' '}
              <code>drive.readonly</code>, для записи — <code>spreadsheets</code>.
            </InfoBox>
          )}

          <div className="settings-block">
            <div className="section-kicker">Папка-источник CSV</div>
            {draft.google.folderId || draft.google.folderName ? (
              <div className="selection-pill">
                <Icon name="folder" size={18} />
                <div>
                  <strong>{draft.google.folderName || 'Папка Drive'}</strong>
                  <span>{draft.google.folderId || 'ID не указан'}</span>
                </div>
              </div>
            ) : (
              <div className="selection-empty">
                <Icon name="folder" size={18} />
                <span>Папка не выбрана</span>
              </div>
            )}

            <div className="button-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handlePickFolder()}
                disabled={auth.status !== 'authorized' || folderBusy !== null || !pickerReady}
                title={
                  !pickerReady
                    ? 'Google Picker не настроен: нужны VITE_GOOGLE_API_KEY и VITE_GOOGLE_PROJECT_NUMBER'
                    : undefined
                }
              >
                {folderBusy === 'picker' ? (
                  <span className="spinner spinner-dark" aria-hidden="true" />
                ) : (
                  <Icon name="folder" size={15} />
                )}
                Выбрать папку
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void handleSearchArchive()}
                disabled={auth.status !== 'authorized' || folderBusy !== null}
                title="Найти папки с именем Wahoo_Archive"
              >
                {folderBusy === 'search' ? (
                  <span className="spinner spinner-dark" aria-hidden="true" />
                ) : (
                  <Icon name="refresh" size={15} />
                )}
                Найти Wahoo_Archive
              </button>
            </div>
            {foldersError && <InfoBox tone="warning">{foldersError}</InfoBox>}
            {folderCandidates.length > 0 && (
              <div className="candidate-list">
                <span className="field-hint">Найдено несколько папок с именем Wahoo_Archive:</span>
                {folderCandidates.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className="candidate-button"
                    onClick={() => {
                      patchGoogle({ folderId: f.id, folderName: f.name });
                      setFolderCandidates([]);
                    }}
                  >
                    <Icon name="folder" size={15} />
                    <span>{f.name}</span>
                    <code>{f.id}</code>
                  </button>
                ))}
              </div>
            )}
            <details className="manual-details">
              <summary>Ввести ID папки вручную</summary>
              <Field label="ID папки или ссылка Google Drive">
                <input
                  type="text"
                  value={draft.google.folderId}
                  onChange={(e) =>
                    patchGoogle({ folderId: e.target.value, folderName: e.target.value ? '' : draft.google.folderName })
                  }
                  onBlur={(e) => {
                    const id = extractFolderId(e.target.value);
                    if (id !== draft.google.folderId) patchGoogle({ folderId: id });
                  }}
                  placeholder="1AbCdEf..."
                  spellCheck={false}
                />
              </Field>
            </details>
          </div>

          <div className="settings-divider" />

          <div className="settings-block">
            <div className="section-kicker">Таблица Google Sheets</div>
            {draft.google.spreadsheetId || draft.google.spreadsheetName ? (
              <div className="selection-pill">
                <Icon name="sheet" size={18} />
                <div>
                  <strong>{draft.google.spreadsheetName || 'Google Таблица'}</strong>
                  <span>{draft.google.spreadsheetId || 'ID не указан'}</span>
                </div>
              </div>
            ) : (
              <div className="selection-empty">
                <Icon name="sheet" size={18} />
                <span>Таблица не выбрана</span>
              </div>
            )}

            <div className="button-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handlePickSpreadsheet()}
                disabled={pickerBusy !== null || !pickerReady || auth.status !== 'authorized'}
                title={
                  !pickerReady
                    ? 'Google Picker не настроен: нужны VITE_GOOGLE_API_KEY и VITE_GOOGLE_PROJECT_NUMBER'
                    : undefined
                }
              >
                {pickerBusy === 'spreadsheet' ? (
                  <span className="spinner spinner-dark" aria-hidden="true" />
                ) : (
                  <Icon name="sheet" size={15} />
                )}
                Выбрать таблицу
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void loadSheets(draft.google.spreadsheetId)}
                disabled={!draft.google.spreadsheetId || sheetsLoading || auth.status !== 'authorized'}
              >
                {sheetsLoading ? (
                  <span className="spinner spinner-dark" aria-hidden="true" />
                ) : (
                  <Icon name="refresh" size={15} />
                )}
                Загрузить листы
              </button>
            </div>
            {sheetsError && <InfoBox tone="warning">{sheetsError}</InfoBox>}
            {auth.status !== 'authorized' && draft.google.spreadsheetId && (
              <p className="hint">Чтобы загрузить список листов, подключите Google.</p>
            )}
            <details className="manual-details">
              <summary>Ввести ID таблицы вручную</summary>
              <Field label="ID таблицы или ссылка">
                <input
                  type="text"
                  value={draft.google.spreadsheetId}
                  onChange={(e) => patchGoogle({ spreadsheetId: e.target.value })}
                  onBlur={(e) => {
                    const id = extractSpreadsheetId(e.target.value);
                    if (id !== draft.google.spreadsheetId) patchGoogle({ spreadsheetId: id });
                  }}
                  placeholder="1AbCdEf..."
                  spellCheck={false}
                />
              </Field>
            </details>
          </div>

          <div className="field-grid two">
            <Field label="Режим записи" hint="По умолчанию — отдельный лист AI-анализа.">
              <select
                value={draft.google.mode}
                onChange={(e) =>
                  patchGoogle({ mode: e.target.value as AppSettings['google']['mode'] })
                }
              >
                <option value="separate_sheet">Отдельный лист</option>
                <option value="append">Добавить строку</option>
                <option value="update">Обновить по ключу</option>
              </select>
            </Field>
          </div>

          {draft.google.mode === 'separate_sheet' ? (
            <Field
              label="Имя отдельного листа AI-анализа"
              hint="Если листа нет, он будет создан при первой записи вместе с заголовком."
            >
              <input
                type="text"
                value={draft.google.separateSheetName}
                onChange={(e) => patchGoogle({ separateSheetName: e.target.value })}
                list="sheet-suggestions"
                placeholder="Тренировки_AI"
              />
            </Field>
          ) : (
            <Field
              label="Лист для записи"
              hint={
                sheets.length
                  ? 'Заголовок ищется по именам столбцов. Столбец summary должен уже существовать.'
                  : 'Нажмите «Загрузить листы» после выбора таблицы, чтобы увидеть список.'
              }
            >
              <select
                value={draft.google.sheetName}
                onChange={(e) => patchGoogle({ sheetName: e.target.value })}
                disabled={sheetOptions.length === 0}
              >
                {sheetOptions.length === 0 && <option value="">Список листов не загружен</option>}
                {sheetOptions.map((title) => (
                  <option key={title} value={title}>
                    {title}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <datalist id="sheet-suggestions">
            {sheets.map((s) => (
              <option key={s.title} value={s.title} />
            ))}
          </datalist>

          {draft.google.mode === 'update' && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.google.updateMetrics}
                onChange={(e) => patchGoogle({ updateMetrics: e.target.checked })}
              />
              <span>
                <strong>Пересчитывать метрики при update</strong>
                <small>
                  Если выключено, обновляется только summary. Включённый режим перезапишет метрики
                  значениями PWA — сначала проверьте совместимость формул.
                </small>
              </span>
            </label>
          )}

          <InfoBox tone={draft.google.mode === 'separate_sheet' ? 'info' : 'warning'}>
            {draft.google.mode === 'separate_sheet'
              ? 'Отдельный лист создаётся/проверяется автоматически; существующий лист n8n не меняется.'
              : 'PWA не добавляет столбец summary в существующий лист. Если его нет, запись будет заблокирована.'}
          </InfoBox>
        </section>

        <div className="settings-stack">
          <section className="card">
            <div className="card-head">
              <div className="card-title-group">
                <span className="icon-badge icon-badge-sand">
                  <Icon name="sliders" size={20} />
                </span>
                <div>
                  <h2>Данные и расчёт</h2>
                  <p className="card-sub">Единицы CSV, время и пульсовые зоны влияют на все метрики.</p>
                </div>
              </div>
            </div>

            <div className="field-grid two">
              <Field label="Единица speed в CSV" hint="В FIT обычно м/с; экспорт sport-calculator.com — км/ч.">
                <select
                  value={draft.data.speedUnit}
                  onChange={(e) => patchData({ speedUnit: e.target.value as DataSettings['speedUnit'] })}
                >
                  {SPEED_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Единица distance в CSV">
                <select
                  value={draft.data.distanceUnit}
                  onChange={(e) => patchData({ distanceUnit: e.target.value as DataSettings['distanceUnit'] })}
                >
                  {DISTANCE_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Часовой пояс" hint="IANA-имя; влияет на date и start_time в таблице.">
                <input
                  type="text"
                  value={draft.data.timeZone}
                  onChange={(e) => patchData({ timeZone: e.target.value })}
                  list="timezone-suggestions"
                  spellCheck={false}
                />
              </Field>
              <Field label="Timestamp без зоны" hint="FIT-время обычно UTC.">
                <select
                  value={draft.data.naiveTimestamp}
                  onChange={(e) =>
                    patchData({ naiveTimestamp: e.target.value as DataSettings['naiveTimestamp'] })
                  }
                >
                  <option value="utc">Считать UTC</option>
                  <option value="local">Считать локальным временем</option>
                </select>
              </Field>
            </div>
            <datalist id="timezone-suggestions">
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>

            <div className="settings-divider" />
            <div className="section-kicker">Пульсовые зоны, BPM</div>
            <div className="field-grid four">
              <Field label="Начало Z1">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={draft.data.hrZones.z1Min}
                  onChange={(e) => patchZone('z1Min', Number(e.target.value))}
                />
              </Field>
              <Field label="Конец Z1">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={draft.data.hrZones.z1Max}
                  onChange={(e) => patchZone('z1Max', Number(e.target.value))}
                />
              </Field>
              <Field label="Конец Z2">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={draft.data.hrZones.z2Max}
                  onChange={(e) => patchZone('z2Max', Number(e.target.value))}
                />
              </Field>
              <Field label="Конец Z3">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={draft.data.hrZones.z3Max}
                  onChange={(e) => patchZone('z3Max', Number(e.target.value))}
                />
              </Field>
            </div>
            <p className="hint">
              Z1: [{draft.data.hrZones.z1Min}; {draft.data.hrZones.z1Max}), Z2: [{draft.data.hrZones.z1Max};{' '}
              {draft.data.hrZones.z2Max}), Z3: [{draft.data.hrZones.z2Max}; {draft.data.hrZones.z3Max}), выше Z3 — от{' '}
              {draft.data.hrZones.z3Max}.
            </p>

            <Field label="Минимальная пауза, с" hint="Неактивные интервалы короче этого порога не считаются паузами.">
              <input
                type="number"
                min={1}
                step={1}
                value={draft.data.pauseMinSec}
                onChange={(e) => patchData({ pauseMinSec: Number(e.target.value) })}
              />
            </Field>
            <p className="hint">
              Допущение: 1 строка CSV ≈ 1 секунда. При нерегулярных timestamp расчёт будет приближённым.
            </p>
          </section>

          <section className="card">
            <div className="card-head">
              <div className="card-title-group">
                <span className="icon-badge icon-badge-coral">
                  <Icon name="sparkles" size={20} />
                </span>
                <div>
                  <h2>LLM</h2>
                  <p className="card-sub">Провайдер, модель и ключ. Переключение — только здесь.</p>
                </div>
              </div>
            </div>

            <div className="field-grid two">
              <Field label="Провайдер">
                <select
                  value={draft.llm.provider}
                  onChange={(e) => {
                    setTestState(null);
                    patchDraft((p) => setActiveLlmProvider(p, e.target.value as LlmProvider));
                  }}
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI-compatible (DeepSeek и др.)</option>
                </select>
              </Field>
              <Field label="Base URL" hint="Для Gemini — .../v1beta, для DeepSeek — https://api.deepseek.com">
                <input
                  type="url"
                  value={draft.llm.baseUrl}
                  onChange={(e) => patchLlm({ baseUrl: e.target.value })}
                  spellCheck={false}
                />
              </Field>
              <Field label="Модель">
                <input
                  type="text"
                  value={draft.llm.model}
                  onChange={(e) => patchLlm({ model: e.target.value })}
                  placeholder={LLM_DEFAULTS[draft.llm.provider].model}
                  spellCheck={false}
                />
              </Field>
              <Field label="API-ключ" hint="Ключ хранится в localStorage. Не используйте на общих устройствах.">
                <div className="secret-input">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={draft.llm.apiKey}
                    onChange={(e) => patchLlm({ apiKey: e.target.value })}
                    placeholder="Вставьте ключ"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="secret-toggle"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Скрыть ключ' : 'Показать ключ'}
                  >
                    {showKey ? 'Скрыть' : 'Показать'}
                  </button>
                </div>
              </Field>
            </div>
            {draft.llm.apiKey && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  if (window.confirm('Очистить API-ключ LLM?')) patchLlm({ apiKey: '' });
                }}
              >
                Очистить ключ
              </button>
            )}

            <div className="llm-warning">
              <Icon name="lock" size={17} />
              <div>
                <strong>Ключ хранится на этом устройстве. Не используйте на общих устройствах.</strong>
                <span>
                  При переключении провайдера Base URL и модель заменяются на значения по умолчанию, а ключ
                  очищается. Прямой вызов из браузера можно ограничить HTTP referrer в AI Studio; прокси —
                  необязательное улучшение.
                </span>
              </div>
            </div>

            <div className="test-row">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleTestConnection()}
                disabled={testing || !draft.llm.apiKey.trim()}
              >
                {testing ? <span className="spinner spinner-dark" aria-hidden="true" /> : <Icon name="refresh" size={16} />}
                {testing ? 'Проверяю…' : 'Проверить соединение'}
              </button>
              {!draft.llm.apiKey.trim() && (
                <span className="muted small">Введите API-ключ, чтобы проверить соединение.</span>
              )}
            </div>
            {testState && (
              <div className={`test-result test-result-${testState.kind}`} role="status">
                <Icon name={testState.kind === 'ok' ? 'check' : 'alert'} size={16} />
                {testState.text}
              </div>
            )}
          </section>
        </div>
      </div>

      {saveErrors.length > 0 && (
        <div className="form-errors" role="alert">
          <strong>Проверьте настройки:</strong>
          <ul>
            {saveErrors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="save-bar">
        <div className="save-bar-text">
          {saveNotice ? (
            <span className="saved-note">
              <Icon name="check" size={16} />
              {saveNotice}
            </span>
          ) : (
            <span className="muted small">Изменения применяются только после сохранения.</span>
          )}
        </div>
        <div className="save-actions">
          <button type="button" className="btn btn-ghost" onClick={handleReset}>
            Сбросить изменения
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSave}>
            <Icon name="save" size={17} />
            Сохранить настройки
          </button>
        </div>
      </div>
    </div>
  );
}
