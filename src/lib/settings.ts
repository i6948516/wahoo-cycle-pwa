import type {
  AppSettings,
  DistanceUnit,
  HrZones,
  LlmProvider,
  NaiveTimestampMode,
  SpeedUnit,
  WriteMode,
} from './types';

export const SETTINGS_STORAGE_KEY = 'cycle-wahoo-fit:settings:v1';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export const LLM_DEFAULTS: Record<LlmProvider, { baseUrl: string; model: string }> = {
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite',
  },
  openai: {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
  },
};

export const DEFAULT_HR_ZONES: HrZones = {
  z1Min: 100,
  z1Max: 120,
  z2Max: 140,
  z3Max: 160,
};

function detectTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';
  } catch {
    return 'Europe/Moscow';
  }
}

export function createDefaultSettings(): AppSettings {
  return {
    version: 1,
    google: {
      folderId: '',
      folderName: '',
      spreadsheetId: '',
      spreadsheetName: '',
      sheetName: '',
      separateSheetName: 'Тренировки_AI',
      mode: 'separate_sheet',
      updateMetrics: false,
    },
    data: {
      speedUnit: 'km/h',
      distanceUnit: 'km',
      timeZone: detectTimeZone(),
      naiveTimestamp: 'utc',
      hrZones: { ...DEFAULT_HR_ZONES },
      pauseMinSec: 10,
    },
    llm: {
      provider: 'gemini',
      baseUrl: LLM_DEFAULTS.gemini.baseUrl,
      model: LLM_DEFAULTS.gemini.model,
      apiKey: '',
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function nonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function validTimeZone(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: value }).format(new Date());
    return value;
  } catch {
    return fallback;
  }
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Мягкое чтение: некорректные поля заменяются значениями по умолчанию. */
export function loadSettings(storage?: StorageLike): AppSettings {
  const defaults = createDefaultSettings();
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return defaults;

  const raw = store.getItem(SETTINGS_STORAGE_KEY);
  if (!raw) return defaults;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!isRecord(parsed)) return defaults;

  const google = isRecord(parsed.google) ? parsed.google : {};
  const data = isRecord(parsed.data) ? parsed.data : {};
  const zones = isRecord(data.hrZones) ? data.hrZones : {};
  const llm = isRecord(parsed.llm) ? parsed.llm : {};

  const provider = oneOf<LlmProvider>(llm.provider, ['gemini', 'openai'], defaults.llm.provider);
  const providerDefaults = LLM_DEFAULTS[provider];

  return {
    version: 1,
    google: {
      folderId: str(google.folderId, defaults.google.folderId),
      folderName: str(google.folderName, defaults.google.folderName),
      spreadsheetId: str(google.spreadsheetId, defaults.google.spreadsheetId),
      spreadsheetName: str(google.spreadsheetName, defaults.google.spreadsheetName),
      sheetName: str(google.sheetName, defaults.google.sheetName),
      separateSheetName: nonEmptyString(google.separateSheetName, defaults.google.separateSheetName),
      mode: oneOf<WriteMode>(
        google.mode,
        ['separate_sheet', 'append', 'update'],
        defaults.google.mode,
      ),
      updateMetrics: bool(google.updateMetrics, defaults.google.updateMetrics),
    },
    data: {
      speedUnit: oneOf<SpeedUnit>(data.speedUnit, ['m/s', 'km/h'], defaults.data.speedUnit),
      distanceUnit: oneOf<DistanceUnit>(data.distanceUnit, ['m', 'km'], defaults.data.distanceUnit),
      timeZone: validTimeZone(data.timeZone, defaults.data.timeZone),
      naiveTimestamp: oneOf<NaiveTimestampMode>(
        data.naiveTimestamp,
        ['utc', 'local'],
        defaults.data.naiveTimestamp,
      ),
      hrZones: {
        z1Min: finiteNumber(zones.z1Min, defaults.data.hrZones.z1Min),
        z1Max: finiteNumber(zones.z1Max, defaults.data.hrZones.z1Max),
        z2Max: finiteNumber(zones.z2Max, defaults.data.hrZones.z2Max),
        z3Max: finiteNumber(zones.z3Max, defaults.data.hrZones.z3Max),
      },
      pauseMinSec: finiteNumber(data.pauseMinSec, defaults.data.pauseMinSec),
    },
    llm: {
      provider,
      baseUrl: nonEmptyString(llm.baseUrl, providerDefaults.baseUrl),
      model: nonEmptyString(llm.model, providerDefaults.model),
      apiKey: str(llm.apiKey, defaults.llm.apiKey),
    },
  };
}

export function sanitizeSettings(settings: AppSettings): AppSettings {
  const trim = (s: string) => s.trim();
  return {
    version: 1,
    google: {
      ...settings.google,
      folderId: trim(settings.google.folderId),
      folderName: trim(settings.google.folderName),
      spreadsheetId: trim(settings.google.spreadsheetId),
      spreadsheetName: trim(settings.google.spreadsheetName),
      sheetName: trim(settings.google.sheetName),
      separateSheetName: trim(settings.google.separateSheetName),
    },
    data: {
      ...settings.data,
      timeZone: trim(settings.data.timeZone),
      hrZones: { ...settings.data.hrZones },
    },
    llm: {
      ...settings.llm,
      baseUrl: trim(settings.llm.baseUrl),
      model: trim(settings.llm.model),
      apiKey: trim(settings.llm.apiKey),
    },
  };
}

export function saveSettings(settings: AppSettings, storage?: StorageLike): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) throw new Error('localStorage недоступен');
  store.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateSettings(settings: AppSettings): string[] {
  const errors: string[] = [];
  const { google, data, llm } = settings;

  const z = data.hrZones;
  const zoneValues = [z.z1Min, z.z1Max, z.z2Max, z.z3Max];
  if (zoneValues.some((x) => !Number.isFinite(x) || x <= 0)) {
    errors.push('Границы пульсовых зон должны быть положительными числами.');
  } else if (!(z.z1Min < z.z1Max && z.z1Max < z.z2Max && z.z2Max < z.z3Max)) {
    errors.push('Границы пульсовых зон должны возрастать: z1Min < z1Max < z2Max < z3Max.');
  }

  if (!Number.isFinite(data.pauseMinSec) || data.pauseMinSec <= 0) {
    errors.push('Минимальная пауза должна быть больше 0 секунд.');
  }

  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: data.timeZone }).format(new Date());
  } catch {
    errors.push('Некорректный часовой пояс. Используйте IANA-имя, например Europe/Moscow.');
  }

  if (!['m/s', 'km/h'].includes(data.speedUnit)) {
    errors.push('Некорректная единица скорости.');
  }
  if (!['m', 'km'].includes(data.distanceUnit)) {
    errors.push('Некорректная единица дистанции.');
  }

  if (google.mode === 'separate_sheet' && !google.separateSheetName.trim()) {
    errors.push('Укажите имя отдельного листа AI-анализа.');
  }
  if (google.mode !== 'separate_sheet' && !google.sheetName.trim()) {
    errors.push('Выберите лист Google Sheets для режима append/update.');
  }

  const badSheetName = (name: string): boolean =>
    name.length > 100 || /[\\/?*[\]:]/.test(name);
  if (google.mode === 'separate_sheet' && badSheetName(google.separateSheetName)) {
    errors.push('Имя листа AI-анализа содержит недопустимые символы (\\ / ? * [ ] :) или длиннее 100 символов.');
  }
  if (google.mode !== 'separate_sheet' && google.sheetName && badSheetName(google.sheetName)) {
    errors.push('Имя выбранного листа содержит недопустимые символы или длиннее 100 символов.');
  }

  if (!isHttpUrl(llm.baseUrl)) {
    errors.push('Base URL LLM должен начинаться с http:// или https://.');
  }
  if (!llm.model.trim()) {
    errors.push('Укажите модель LLM.');
  }
  if (!['gemini', 'openai'].includes(llm.provider)) {
    errors.push('Некорректный провайдер LLM.');
  }

  return errors;
}

export function setActiveLlmProvider(
  settings: AppSettings,
  provider: LlmProvider,
): AppSettings {
  if (settings.llm.provider === provider) return settings;
  const defaults = LLM_DEFAULTS[provider];
  return {
    ...settings,
    llm: {
      provider,
      baseUrl: defaults.baseUrl,
      model: defaults.model,
      // Ключ другого провайдера не отправляем новому сервису.
      apiKey: '',
    },
  };
}
