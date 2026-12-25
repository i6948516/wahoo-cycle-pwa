import { describe, expect, it } from 'vitest';
import {
  SETTINGS_STORAGE_KEY,
  createDefaultSettings,
  loadSettings,
  sanitizeSettings,
  saveSettings,
  setActiveLlmProvider,
  validateSettings,
  type StorageLike,
} from './settings';

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('settings', () => {
  it('returns defaults when storage is empty or broken', () => {
    const store = memoryStorage();
    expect(loadSettings(store).google.mode).toBe('separate_sheet');
    expect(loadSettings(store).data.speedUnit).toBe('km/h');
    expect(loadSettings(store).data.distanceUnit).toBe('km');
    store.setItem(SETTINGS_STORAGE_KEY, 'not-json');
    expect(loadSettings(store).google.mode).toBe('separate_sheet');
  });

  it('saves and loads normalized settings', () => {
    const store = memoryStorage();
    const settings = createDefaultSettings();
    settings.llm.apiKey = '  secret-key  ';
    settings.google.spreadsheetId = '  sheet-id  ';
    saveSettings(settings, store);

    const loaded = loadSettings(store);
    expect(loaded.llm.apiKey).toBe('secret-key');
    expect(loaded.google.spreadsheetId).toBe('sheet-id');
    expect(loaded.google.mode).toBe('separate_sheet');
  });

  it('does not discard a saved key because of one malformed nested field', () => {
    const store = memoryStorage();
    const settings = createDefaultSettings();
    settings.llm.apiKey = 'saved-key';
    store.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...settings, data: { ...settings.data, pauseMinSec: 'oops' } }),
    );
    const loaded = loadSettings(store);
    expect(loaded.llm.apiKey).toBe('saved-key');
    expect(loaded.data.pauseMinSec).toBe(settings.data.pauseMinSec);
  });

  it('clears the key when the provider changes', () => {
    const settings = createDefaultSettings();
    settings.llm.apiKey = 'gemini-key';
    const switched = setActiveLlmProvider(settings, 'openai');
    expect(switched.llm.provider).toBe('openai');
    expect(switched.llm.baseUrl).toBe('https://api.deepseek.com');
    expect(switched.llm.model).toBe('deepseek-chat');
    expect(switched.llm.apiKey).toBe('');
  });

  it('validates zones, timezone and mode targets', () => {
    expect(validateSettings(createDefaultSettings())).toHaveLength(0);

    const settings = createDefaultSettings();
    settings.data.hrZones.z1Max = 90;
    settings.data.timeZone = 'Mars/Olympus';
    settings.google.mode = 'append';
    settings.google.sheetName = '';
    const errors = validateSettings(settings);
    expect(errors.join(' ')).toContain('возрастать');
    expect(errors.join(' ')).toContain('часовой пояс');
    expect(errors.join(' ')).toContain('лист Google Sheets');
  });

  it('sanitizeSettings returns a deep-ish copy without mutating source', () => {
    const settings = createDefaultSettings();
    const clean = sanitizeSettings(settings);
    clean.data.hrZones.z1Max = 999;
    expect(settings.data.hrZones.z1Max).toBe(120);
  });
});
