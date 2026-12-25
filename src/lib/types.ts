export type WriteMode = 'separate_sheet' | 'append' | 'update';
export type SpeedUnit = 'm/s' | 'km/h';
export type DistanceUnit = 'm' | 'km';
export type LlmProvider = 'gemini' | 'openai';
export type NaiveTimestampMode = 'utc' | 'local';
export type AppTab = 'analyze' | 'feed' | 'settings';

export interface HrZones {
  z1Min: number;
  z1Max: number;
  z2Max: number;
  z3Max: number;
}

export interface GoogleSettings {
  folderId: string;
  folderName: string;
  spreadsheetId: string;
  spreadsheetName: string;
  sheetName: string;
  separateSheetName: string;
  mode: WriteMode;
  updateMetrics: boolean;
}

export interface DataSettings {
  speedUnit: SpeedUnit;
  distanceUnit: DistanceUnit;
  timeZone: string;
  naiveTimestamp: NaiveTimestampMode;
  hrZones: HrZones;
  pauseMinSec: number;
}

export interface LlmSettings {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AppSettings {
  version: 1;
  google: GoogleSettings;
  data: DataSettings;
  llm: LlmSettings;
}

/** Файл, выбранный из Drive или загруженный вручную. Хранится только в памяти вкладки. */
export interface CsvSource {
  kind: 'drive' | 'upload';
  name: string;
  createdTime?: string;
  driveFileId?: string;
  text: string;
  loadedAt: number;
}

export type TrainingAnalysisMetrics = {
  training_type: 'endurance' | 'interval' | 'mixed' | 'recovery' | 'unclear';
  intensity_score: number;
  load_changes_count: number;
  short_intervals_count: number;
  confidence: 'high' | 'medium' | 'low';
};

export type TrainingAnalysis = {
  metrics: TrainingAnalysisMetrics;
  summary: string;
  interval_notes: string;
};
