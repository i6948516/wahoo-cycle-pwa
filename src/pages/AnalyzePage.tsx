import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppSettings, CsvSource, TrainingAnalysis } from '../lib/types';
import { parseWahooCsv, type Sample } from '../lib/csv';
import { buildDataWarnings, computeMetrics, type CycleMetrics } from '../lib/metrics';
import { buildUserPrompt, metricsToSheetRow } from '../lib/summary';
import { SYSTEM_PROMPT } from '../lib/llm/prompts';
import { createLLMClient } from '../lib/llm/factory';
import { downloadCsv, findLatestCsv } from '../lib/google/drive';
import { errorMessage } from '../lib/errors';
import { writeTraining } from '../lib/sheets';
import { useAuth } from '../hooks/useAuth';
import { isGoogleConfigured } from '../lib/google/config';
import {
  CONFIDENCE_LABELS,
  TRAINING_TYPE_LABELS,
  WRITE_MODE_LABELS,
  formatDriveDateTime,
  formatMinutes,
  formatNumber,
  truncate,
} from '../lib/display';
import { Icon } from '../components/Icons';

type Props = {
  settings: AppSettings;
  source: CsvSource | null;
  onSourceChange: (source: CsvSource | null) => void;
  onGoToSettings: () => void;
  onGoToFeed: () => void;
  onWritten: () => void;
};

type Computed =
  | { ok: true; samples: Sample[]; metrics: CycleMetrics; warnings: string[] }
  | { ok: false; error: string };

type WriteStatus = { kind: 'ok' | 'error'; text: string } | null;

function providerLabel(provider: AppSettings['llm']['provider']): string {
  return provider === 'gemini' ? 'Gemini' : 'OpenAI-compatible';
}

function targetSheetName(settings: AppSettings): string {
  return settings.google.mode === 'separate_sheet'
    ? settings.google.separateSheetName.trim()
    : settings.google.sheetName.trim();
}

function targetDescription(settings: AppSettings): string {
  const { mode, sheetName, separateSheetName } = settings.google;
  if (mode === 'separate_sheet') return `отдельный лист «${separateSheetName.trim() || '—'}»`;
  if (mode === 'append') return `лист «${sheetName.trim() || '—'}» — новая строка`;
  return `лист «${sheetName.trim() || '—'}» — обновление по дате и времени`;
}

function Alert({
  tone,
  children,
}: {
  tone: 'error' | 'warning' | 'success' | 'info';
  children: ReactNode;
}) {
  const icon = tone === 'success' ? 'check' : tone === 'info' ? 'info' : 'alert';
  return (
    <div className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <Icon name={icon} size={17} />
      <div>{children}</div>
    </div>
  );
}

function MetricTile({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit?: string;
}) {
  return (
    <div className="metric-tile">
      <div className="metric-label">{label}</div>
      <div className="metric-value">
        {value}
        {unit && <span className="metric-unit">{unit}</span>}
      </div>
    </div>
  );
}

function ZonesSummary({ metrics }: { metrics: CycleMetrics }) {
  const zones = [
    { label: 'Ниже Z1', value: metrics.timeBelowZ1Min, cls: 'zone-below' },
    { label: 'Z1', value: metrics.timeInZ1Min, cls: 'zone-1' },
    { label: 'Z2', value: metrics.timeInZ2Min, cls: 'zone-2' },
    { label: 'Z3', value: metrics.timeInZ3Min, cls: 'zone-3' },
    { label: 'Выше Z3', value: metrics.timeAboveZ3Min, cls: 'zone-above' },
  ];
  const total = zones.reduce((sum, z) => sum + z.value, 0);

  if (total <= 0) return <p className="muted small">Нет валидных HR-сэмплов для расчёта зон.</p>;

  return (
    <div className="zones">
      <div className="zone-bar" aria-label="Распределение времени по пульсовым зонам">
        {zones.map((z) => (
          <span
            key={z.label}
            className={z.cls}
            style={{ width: `${(z.value / total) * 100}%` }}
            title={`${z.label}: ${formatMinutes(z.value)}`}
          />
        ))}
      </div>
      <div className="zone-legend">
        {zones.map((z) => (
          <span key={z.label}>
            <i className={z.cls} />
            {z.label} <strong>{formatMinutes(z.value)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

export function AnalyzePage({
  settings,
  source,
  onSourceChange,
  onGoToSettings,
  onGoToFeed,
  onWritten,
}: Props) {
  const auth = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const analysisRun = useRef(0);

  const [sourceBusy, setSourceBusy] = useState<'drive' | 'file' | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [analysis, setAnalysis] = useState<TrainingAnalysis | null>(null);
  const [analysisModel, setAnalysisModel] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [writeStatus, setWriteStatus] = useState<WriteStatus>(null);
  const [writeTarget, setWriteTarget] = useState<string | null>(null);

  const computed = useMemo<Computed | null>(() => {
    if (!source) return null;
    try {
      const parsed = parseWahooCsv(source.text, {
        speedUnit: settings.data.speedUnit,
        distanceUnit: settings.data.distanceUnit,
        naiveTimestamp: settings.data.naiveTimestamp,
      });
      const metrics = computeMetrics(parsed.samples, {
        pauseMinSec: settings.data.pauseMinSec,
        zones: settings.data.hrZones,
      });
      return {
        ok: true,
        samples: parsed.samples,
        metrics,
        warnings: [...parsed.warnings, ...metrics.warnings, ...buildDataWarnings(metrics, settings.data)],
      };
    } catch (e) {
      return { ok: false, error: errorMessage(e) };
    }
  }, [source, settings.data]);

  useEffect(() => {
    analysisRun.current++;
    setAnalysis(null);
    setAnalysisModel(null);
    setAnalyzing(false);
    setLlmError(null);
    setWriteStatus(null);
    setWriteTarget(null);
  }, [source, settings.data]);

  useEffect(() => {
    setWriteStatus(null);
    setWriteTarget(null);
  }, [
    settings.google.mode,
    settings.google.spreadsheetId,
    settings.google.sheetName,
    settings.google.separateSheetName,
    settings.google.updateMetrics,
  ]);

  const hasLlmKey = Boolean(settings.llm.apiKey.trim());
  const canAnalyze = Boolean(computed?.ok && !analyzing && hasLlmKey);
  const target = targetSheetName(settings);
  const canWrite = Boolean(
    computed?.ok &&
      analysis &&
      auth.status === 'authorized' &&
      settings.google.spreadsheetId &&
      target &&
      !writing &&
      writeStatus?.kind !== 'ok',
  );

  async function handleManualFile(file: File) {
    if (!/\.csv$/i.test(file.name)) {
      setSourceError('Нужен файл с расширением .csv.');
      return;
    }
    setSourceError(null);
    setSourceBusy('file');
    try {
      const text = await file.text();
      onSourceChange({ kind: 'upload', name: file.name, text, loadedAt: Date.now() });
    } catch (e) {
      setSourceError(errorMessage(e));
    } finally {
      setSourceBusy(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDriveCsv() {
    if (!isGoogleConfigured()) {
      setSourceError('Google Cloud не настроен. Заполните .env.local или загрузите файл вручную.');
      return;
    }
    if (auth.status !== 'authorized') {
      setSourceError('Сначала подключите Google кнопкой в правом верхнем углу.');
      return;
    }
    if (!settings.google.folderId.trim()) {
      setSourceError('Папка-источник не выбрана. Выберите её в настройках.');
      return;
    }
    setSourceError(null);
    setSourceBusy('drive');
    try {
      const file = await findLatestCsv(settings.google.folderId);
      const text = await downloadCsv(file.id);
      onSourceChange({
        kind: 'drive',
        name: file.name,
        createdTime: file.createdTime,
        driveFileId: file.id,
        text,
        loadedAt: Date.now(),
      });
    } catch (e) {
      setSourceError(errorMessage(e));
    } finally {
      setSourceBusy(null);
    }
  }

  async function handleAnalyze() {
    if (!computed?.ok) return;
    if (!settings.llm.apiKey.trim()) {
      setLlmError('API-ключ LLM не задан. Откройте настройки и введите ключ.');
      return;
    }
    const run = ++analysisRun.current;
    setAnalyzing(true);
    setLlmError(null);
    setAnalysis(null);
    setAnalysisModel(null);
    setWriteStatus(null);
    setWriteTarget(null);
    try {
      const client = createLLMClient(settings.llm);
      const userPrompt = buildUserPrompt({
        samples: computed.samples,
        metrics: computed.metrics,
        zones: settings.data.hrZones,
        timeZone: settings.data.timeZone,
      });
      const result = await client.analyze(SYSTEM_PROMPT, userPrompt);
      if (analysisRun.current !== run) return;
      setAnalysis(result);
      setAnalysisModel(`${providerLabel(settings.llm.provider)} · ${settings.llm.model}`);
    } catch (e) {
      if (analysisRun.current === run) setLlmError(errorMessage(e));
    } finally {
      if (analysisRun.current === run) setAnalyzing(false);
    }
  }

  async function handleWrite() {
    if (!computed?.ok || !analysis) return;
    if (!settings.google.spreadsheetId) {
      setWriteStatus({ kind: 'error', text: 'Таблица-получатель не выбрана. Откройте настройки.' });
      return;
    }
    if (!target) {
      setWriteStatus({ kind: 'error', text: 'Лист-получатель не выбран. Откройте настройки.' });
      return;
    }

    setWriting(true);
    setWriteStatus(null);
    setWriteTarget(null);
    try {
      const record = metricsToSheetRow(computed.metrics, analysis.summary, settings.data.timeZone);
      const result = await writeTraining({
        mode: settings.google.mode,
        spreadsheetId: settings.google.spreadsheetId,
        sheetName: settings.google.sheetName,
        separateSheetName: settings.google.separateSheetName,
        record,
        includeMetricsOnUpdate: settings.google.updateMetrics,
      });
      setWriteTarget(result.targetSheet);
      setWriteStatus({
        kind: 'ok',
        text:
          result.rowNumber != null
            ? `Готово: строка ${result.rowNumber} в листе «${result.targetSheet}» обновлена.`
            : `Готово: тренировка записана в лист «${result.targetSheet}».`,
      });
      onWritten();
    } catch (e) {
      setWriteStatus({ kind: 'error', text: errorMessage(e) });
    } finally {
      setWriting(false);
    }
  }

  const driveHint = !isGoogleConfigured()
    ? 'Google Cloud не настроен: заполните .env.local.'
    : auth.status !== 'authorized'
      ? 'Для загрузки из Drive подключите Google.'
      : !settings.google.folderId.trim()
        ? 'Папка-источник не выбрана в настройках.'
        : null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Icon name="activity" size={14} />
            Разбор тренировки
          </div>
          <h1>Пульс, каденс и нагрузка — без мощности</h1>
          <p className="lead">
            Загрузите CSV из Wahoo, проверьте метрики и получите AI-резюме. В LLM уходят только
            агрегаты 30-секундных окон, а не сырые секундные данные.
          </p>
        </div>
        <div className="page-head-meta">
          <span className="chip">
            <Icon name="sparkles" size={14} />
            {providerLabel(settings.llm.provider)} · {settings.llm.model}
          </span>
          <span className="chip">
            <Icon name="sheet" size={14} />
            {WRITE_MODE_LABELS[settings.google.mode]}
          </span>
        </div>
      </div>

      <section className="card source-card">
        <div className="card-head">
          <div className="card-title-group">
            <span className="icon-badge icon-badge-teal">
              <Icon name="file" size={20} />
            </span>
            <div>
              <h2>Источник CSV</h2>
              <p className="card-sub">Последний файл из выбранной папки Drive или файл с устройства.</p>
            </div>
          </div>
          {source && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSourceChange(null)}>
              <Icon name="x" size={15} />
              Убрать
            </button>
          )}
        </div>

        <div
          className={`source-drop ${dragOver ? 'is-drag' : ''} ${source ? 'has-source' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleManualFile(file);
          }}
        >
          {source ? (
            <>
              <div className="source-file">
                <span className="file-mark">
                  <Icon name="file" size={22} />
                </span>
                <div className="source-file-text">
                  <strong>{source.name}</strong>
                  <span>
                    {source.kind === 'drive' && source.createdTime
                      ? `Google Drive · создан ${formatDriveDateTime(source.createdTime)}`
                      : 'Файл с устройства'}
                    {computed?.ok ? ` · ${computed.samples.length} строк` : ''}
                  </span>
                </div>
              </div>
              <div className="source-loaded-badge">
                <Icon name="check" size={15} />
                CSV загружен
              </div>
            </>
          ) : (
            <div className="source-empty">
              <span className="drop-icon">
                <Icon name="upload" size={26} />
              </span>
              <div>
                <strong>Перетащите CSV сюда</strong>
                <span>или выберите способ загрузки ниже. Поддерживается файл .csv.</span>
              </div>
            </div>
          )}
        </div>

        <div className="source-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleDriveCsv()}
            disabled={Boolean(driveHint) || sourceBusy !== null || auth.status !== 'authorized'}
            title={driveHint ?? undefined}
          >
            {sourceBusy === 'drive' ? (
              <span className="spinner" aria-hidden="true" />
            ) : (
              <Icon name="cloud" size={17} />
            )}
            {sourceBusy === 'drive' ? 'Загружаю из Drive…' : 'Загрузить из Drive'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={sourceBusy !== null}
          >
            {sourceBusy === 'file' ? (
              <span className="spinner spinner-dark" aria-hidden="true" />
            ) : (
              <Icon name="upload" size={17} />
            )}
            {sourceBusy === 'file' ? 'Читаю файл…' : 'Выбрать CSV'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="visually-hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleManualFile(file);
            }}
          />
        </div>

        {driveHint && (
          <p className="hint">
            {driveHint}{' '}
            <button type="button" className="link-button" onClick={onGoToSettings}>
              Открыть настройки
            </button>
          </p>
        )}
        {sourceError && <Alert tone="error">{sourceError}</Alert>}
        {computed && !computed.ok && <Alert tone="error">Не удалось разобрать CSV: {computed.error}</Alert>}
      </section>

      <div className="analyze-grid">
        <section className="card preview-card">
          <div className="card-head">
            <div className="card-title-group">
              <span className="icon-badge icon-badge-sand">
                <Icon name="activity" size={20} />
              </span>
              <div>
                <h2>Метрики тренировки</h2>
                <p className="card-sub">Рассчитаны локально до обращения к LLM.</p>
              </div>
            </div>
          </div>

          {!source && (
            <div className="empty-state">
              <span className="empty-icon">
                <Icon name="activity" size={26} />
              </span>
              <h3>Здесь появится расчёт</h3>
              <p>После загрузки CSV мы покажем длительность, пульс, каденс, скорость и зоны.</p>
            </div>
          )}

          {computed?.ok && (
            <>
              <div className="metrics-grid">
                <MetricTile label="Длительность" value={formatMinutes(computed.metrics.durationMin)} />
                <MetricTile label="Активное время" value={formatMinutes(computed.metrics.activeDurationMin)} />
                <MetricTile
                  label="Паузы"
                  value={`${computed.metrics.pauseCount} × ${formatMinutes(computed.metrics.pauseTotalMin)}`}
                />
                <MetricTile label="Дистанция" value={formatNumber(computed.metrics.distanceKm, 2)} unit="км" />
                <MetricTile label="Средний пульс" value={formatNumber(computed.metrics.avgHr, 0)} unit="уд/мин" />
                <MetricTile label="Макс. пульс" value={formatNumber(computed.metrics.maxHr, 0)} unit="уд/мин" />
                <MetricTile
                  label="Средний каденс"
                  value={formatNumber(computed.metrics.avgCadenceActive, 0)}
                  unit="об/мин"
                />
                <MetricTile label="Средняя скорость" value={formatNumber(computed.metrics.avgSpeedKmh, 1)} unit="км/ч" />
              </div>

              <div className="zones-block">
                <div className="section-kicker">
                  <span>Пульсовые зоны</span>
                  <span className="muted small">
                    Z1 {settings.data.hrZones.z1Min}–{settings.data.hrZones.z1Max} · Z2 {settings.data.hrZones.z1Max}–
                    {settings.data.hrZones.z2Max} · Z3 {settings.data.hrZones.z2Max}–{settings.data.hrZones.z3Max} BPM
                  </span>
                </div>
                <ZonesSummary metrics={computed.metrics} />
              </div>

              <div className="units-line">
                <Icon name="sliders" size={15} />
                <span>
                  CSV: скорость {settings.data.speedUnit}, дистанция {settings.data.distanceUnit}, часовой пояс{' '}
                  {settings.data.timeZone}
                </span>
                <button type="button" className="link-button" onClick={onGoToSettings}>
                  изменить
                </button>
              </div>

              {computed.warnings.length > 0 && (
                <div className="stack">
                  {computed.warnings.map((w, idx) => (
                    <Alert tone="warning" key={`${idx}-${w}`}>
                      {w}
                    </Alert>
                  ))}
                </div>
              )}
            </>
          )}
        </section>

        <section className="card ai-card">
          <div className="card-head">
            <div className="card-title-group">
              <span className="icon-badge icon-badge-coral">
                <Icon name="sparkles" size={20} />
              </span>
              <div>
                <h2>AI-разбор</h2>
                <p className="card-sub">
                  {analysis ? 'Готов к записи' : `Без мощности · ${providerLabel(settings.llm.provider)}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => void handleAnalyze()}
              disabled={!canAnalyze}
              title={
                !computed?.ok
                  ? 'Сначала загрузите корректный CSV'
                  : !hasLlmKey
                    ? 'Введите API-ключ в настройках'
                    : undefined
              }
            >
              {analyzing ? <span className="spinner" aria-hidden="true" /> : <Icon name="sparkles" size={16} />}
              {analyzing ? 'Анализирую…' : analysis ? 'Повторить анализ' : 'Анализировать'}
            </button>
          </div>

          {!source && (
            <div className="empty-state">
              <span className="empty-icon empty-icon-coral">
                <Icon name="sparkles" size={26} />
              </span>
              <h3>AI-резюме появится здесь</h3>
              <p>
                Модель получит только сводку по 30-секундным окнам и итоговые метрики. Паттерны ручной
                нагрузки и лаг пульса уже учтены в промпте.
              </p>
            </div>
          )}

          {source && computed && !computed.ok && (
            <div className="empty-state">
              <span className="empty-icon">
                <Icon name="alert" size={26} />
              </span>
              <h3>Сначала исправьте CSV</h3>
              <p>После устранения ошибки разбора можно будет запустить анализ.</p>
            </div>
          )}

          {source && computed?.ok && !analysis && !analyzing && (
            <div className="ai-ready">
              <div className="ai-ready-art" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div>
                <h3>{hasLlmKey ? 'CSV готов к анализу' : 'Нужен API-ключ LLM'}</h3>
                <p>
                  {hasLlmKey
                    ? 'Нажмите «Анализировать» — модель получит итоговые метрики и 30-секундные окна.'
                    : 'Добавьте ключ Gemini или DeepSeek в настройках. Ключ хранится только в этом браузере.'}
                </p>
                {!hasLlmKey && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onGoToSettings}>
                    <Icon name="sliders" size={15} />
                    Открыть настройки
                  </button>
                )}
                {hasLlmKey && (
                  <ul className="what-goes">
                    <li>30-секундные окна, а не сырые секунды</li>
                    <li>пульс, каденс, скорость, паузы и зоны</li>
                    <li>мощность не передаётся и не оценивается</li>
                  </ul>
                )}
              </div>
            </div>
          )}

          {analyzing && (
            <div className="ai-loading" role="status" aria-live="polite">
              <span className="spinner spinner-lg" aria-hidden="true" />
              <div>
                <h3>{providerLabel(settings.llm.provider)} анализирует тренировку</h3>
                <p>Отправлена только сводка: метрики и окна по 30 секунд. Обычно это 5–20 секунд.</p>
              </div>
            </div>
          )}

          {llmError && <Alert tone="error">{llmError}</Alert>}

          {analysis && (
            <div className="ai-result">
              <div className="ai-badges">
                <span className="badge badge-teal">
                  {TRAINING_TYPE_LABELS[analysis.metrics.training_type] ?? analysis.metrics.training_type}
                </span>
                <span className="badge badge-sand">
                  Интенсивность {analysis.metrics.intensity_score}/10
                </span>
                <span className="badge badge-muted">
                  {CONFIDENCE_LABELS[analysis.metrics.confidence] ?? analysis.metrics.confidence}
                </span>
                {analysis.metrics.load_changes_count > 0 && (
                  <span className="badge badge-muted">
                    Изменений нагрузки: {analysis.metrics.load_changes_count}
                  </span>
                )}
                {analysis.metrics.short_intervals_count > 0 && (
                  <span className="badge badge-muted">
                    Коротких интервалов: {analysis.metrics.short_intervals_count}
                  </span>
                )}
              </div>
              {analysisModel && <p className="model-line">Модель: {analysisModel}</p>}
              <div className="result-block">
                <h3>Резюме</h3>
                <p className="ai-summary">{analysis.summary}</p>
              </div>
              <div className="result-block">
                <h3>Интервалы</h3>
                <p className="ai-notes">{analysis.interval_notes}</p>
              </div>
            </div>
          )}

          {analysis && (
            <div className="write-panel">
              <div className="write-info">
                <span className="section-kicker">Запись в Google Sheets</span>
                <strong>{targetDescription(settings)}</strong>
                <span className="muted small">
                  {settings.google.mode === 'update'
                    ? settings.google.updateMetrics
                      ? 'Будут обновлены summary и все метрики в найденной строке.'
                      : 'Будет обновлён только столбец summary; метрики останутся как в таблице.'
                    : 'Строка будет добавлена в лист; существующая структура не меняется.'}
                </span>
              </div>

              {auth.status !== 'authorized' && (
                <Alert tone="info">Подключите Google кнопкой в правом верхнем углу, чтобы записать результат.</Alert>
              )}
              {!settings.google.spreadsheetId && (
                <Alert tone="warning">
                  Таблица-получатель не выбрана.{' '}
                  <button type="button" className="link-button" onClick={onGoToSettings}>
                    Открыть настройки
                  </button>
                </Alert>
              )}
              {settings.google.spreadsheetId && !target && (
                <Alert tone="warning">
                  Лист-получатель не выбран.{' '}
                  <button type="button" className="link-button" onClick={onGoToSettings}>
                    Открыть настройки
                  </button>
                </Alert>
              )}

              {writeStatus?.kind === 'error' && <Alert tone="error">{writeStatus.text}</Alert>}
              {writeStatus?.kind === 'ok' && (
                <Alert tone="success">
                  {writeStatus.text}{' '}
                  <button type="button" className="link-button" onClick={onGoToFeed}>
                    Открыть ленту
                  </button>
                </Alert>
              )}

              <div className="write-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-wide"
                  onClick={() => void handleWrite()}
                  disabled={!canWrite}
                >
                  {writing ? (
                    <span className="spinner" aria-hidden="true" />
                  ) : writeStatus?.kind === 'ok' ? (
                    <Icon name="check" size={17} />
                  ) : (
                    <Icon name="sheet" size={17} />
                  )}
                  {writing
                    ? 'Записываю…'
                    : writeStatus?.kind === 'ok'
                      ? 'Записано'
                      : settings.google.mode === 'update'
                        ? 'Обновить строку'
                        : 'Записать в Google Sheets'}
                </button>
                {writeStatus?.kind === 'ok' && writeTarget && (
                  <span className="written-note">
                    <Icon name="check" size={15} />
                    {truncate(writeTarget, 40)}
                  </span>
                )}
              </div>
              {writeStatus?.kind !== 'ok' && (
                <p className="hint">
                  <Icon name="lock" size={13} /> Запись выполняется только по явному нажатию. Существующий лист
                  без столбца summary не изменяется.
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      {source && computed?.ok && (
        <p className="page-footnote">
          Запись не выполняется автоматически. Тренировка: {formatMinutes(computed.metrics.durationMin)} ·{' '}
          {computed.samples.length} сэмплов · источник {source.kind === 'drive' ? 'Google Drive' : 'локальный файл'}.
        </p>
      )}
    </div>
  );
}
