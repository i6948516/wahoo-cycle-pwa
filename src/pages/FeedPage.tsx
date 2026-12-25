import { useEffect, useState } from 'react';
import type { AppSettings } from '../lib/types';
import { loadFeed, type FeedTraining } from '../lib/feed';
import { useAuth } from '../hooks/useAuth';
import { errorMessage } from '../lib/errors';
import {
  FIELD_LABELS,
  asNumber,
  formatDurationCell,
  formatMinutes,
  formatNumber,
  formatTrainingDate,
  truncate,
} from '../lib/display';
import { Icon } from '../components/Icons';

type Props = {
  settings: AppSettings;
  refreshToken: number;
  onGoToSettings: () => void;
};

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

function Zones({ fields }: { fields: FeedTraining['fields'] }) {
  const zones = [
    { key: 'time_below_z1_min', label: 'Ниже Z1', cls: 'zone-below' },
    { key: 'time_in_z1_min', label: 'Z1', cls: 'zone-1' },
    { key: 'time_in_z2_min', label: 'Z2', cls: 'zone-2' },
    { key: 'time_in_z3_min', label: 'Z3', cls: 'zone-3' },
    { key: 'time_above_z3_min', label: 'Выше Z3', cls: 'zone-above' },
  ].map((z) => {
    const days = asNumber(fields[z.key]) ?? 0;
    return { ...z, minutes: Math.max(0, days * 1440) };
  });
  const total = zones.reduce((sum, z) => sum + z.minutes, 0);
  if (total <= 0) return null;

  return (
    <div className="zones-block">
      <div className="section-kicker">
        <span>Пульсовые зоны</span>
      </div>
      <div className="zone-bar">
        {zones.map((z) => (
          <span
            key={z.key}
            className={z.cls}
            style={{ width: `${(z.minutes / total) * 100}%` }}
            title={`${z.label}: ${formatMinutes(z.minutes)}`}
          />
        ))}
      </div>
      <div className="zone-legend">
        {zones.map((z) => (
          <span key={z.key}>
            <i className={z.cls} />
            {z.label} <strong>{formatMinutes(z.minutes)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function DetailPanel({ training }: { training: FeedTraining }) {
  const f = training.fields;
  const pairs: Array<{ label: string; value: string; unit?: string }> = [
    { label: FIELD_LABELS.avg_hr ?? 'Средний пульс', value: formatNumber(f.avg_hr, 0), unit: 'уд/мин' },
    { label: FIELD_LABELS.avg_hr_active ?? 'Активный пульс', value: formatNumber(f.avg_hr_active, 0), unit: 'уд/мин' },
    { label: FIELD_LABELS.max_hr ?? 'Макс. пульс', value: formatNumber(f.max_hr, 0), unit: 'уд/мин' },
    { label: FIELD_LABELS.avg_cadence_active ?? 'Средний каденс', value: formatNumber(f.avg_cadence_active, 0), unit: 'об/мин' },
    { label: FIELD_LABELS.max_cadence ?? 'Макс. каденс', value: formatNumber(f.max_cadence, 0), unit: 'об/мин' },
    { label: FIELD_LABELS.avg_speed_kmh ?? 'Средняя скорость', value: formatNumber(f.avg_speed_kmh, 1), unit: 'км/ч' },
    { label: FIELD_LABELS.max_speed_kmh ?? 'Макс. скорость', value: formatNumber(f.max_speed_kmh, 1), unit: 'км/ч' },
    { label: FIELD_LABELS.distance_km ?? 'Дистанция', value: formatNumber(f.distance_km, 2), unit: 'км' },
    { label: FIELD_LABELS.hr_drift_bpm ?? 'Дрейф пульса', value: formatNumber(f.hr_drift_bpm, 1), unit: 'уд/мин' },
    { label: FIELD_LABELS.cadence_stability ?? 'Стабильность каденса', value: formatNumber(f.cadence_stability, 3) },
    { label: FIELD_LABELS.cadence_std ?? 'Каденс, σ', value: formatNumber(f.cadence_std, 2) },
  ];

  const duration = formatDurationCell(f.duration_min);
  const active = formatDurationCell(f.active_duration_min);
  const pauses = `${formatNumber(f.pause_count, 0)} × ${formatDurationCell(f.pause_total_min)}`;

  return (
    <section className="card feed-detail">
      <div className="feed-detail-head">
        <div>
          <div className="eyebrow">Тренировка</div>
          <h2>{formatTrainingDate(training.date, training.startTime)}</h2>
        </div>
        <span className="row-badge" title="Номер строки в листе">
          строка {training.rowNumber}
        </span>
      </div>

      <div className="summary-box">
        <div className="section-kicker">
          <Icon name="sparkles" size={14} />
          AI-резюме
        </div>
        {training.summary ? (
          <p>{training.summary}</p>
        ) : (
          <p className="muted">У этой тренировки пока нет AI-резюме.</p>
        )}
      </div>

      <div className="detail-stats">
        <div>
          <span>Длительность</span>
          <strong>{duration}</strong>
        </div>
        <div>
          <span>Активное время</span>
          <strong>{active}</strong>
        </div>
        <div>
          <span>Паузы</span>
          <strong>{pauses}</strong>
        </div>
      </div>

      <div className="detail-grid">
        {pairs.map((p) => (
          <div key={p.label}>
            <span>{p.label}</span>
            <strong>
              {p.value}
              {p.value !== '—' && p.unit && <small>{p.unit}</small>}
            </strong>
          </div>
        ))}
      </div>

      <Zones fields={f} />
    </section>
  );
}

export function FeedPage({ settings, refreshToken, onGoToSettings }: Props) {
  const auth = useAuth();
  const [state, setState] = useState<LoadState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<FeedTraining[]>([]);
  const [missingSheet, setMissingSheet] = useState(false);
  const [spreadsheetTitle, setSpreadsheetTitle] = useState('');
  const [selectedRowNumber, setSelectedRowNumber] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const targetSheet =
    settings.google.mode === 'separate_sheet'
      ? settings.google.separateSheetName.trim()
      : settings.google.sheetName.trim();

  useEffect(() => {
    let cancelled = false;

    if (
      !settings.google.spreadsheetId ||
      !targetSheet ||
      auth.status !== 'authorized'
    ) {
      setRows([]);
      setMissingSheet(false);
      setError(null);
      setState('idle');
      return;
    }

    setState('loading');
    setError(null);

    void loadFeed(settings.google.spreadsheetId, targetSheet, 20)
      .then((result) => {
        if (cancelled) return;
        setRows(result.rows);
        setMissingSheet(result.missingSheet);
        setSpreadsheetTitle(result.spreadsheetTitle);
        setState('ready');
        setSelectedRowNumber((prev) =>
          prev != null && result.rows.some((r) => r.rowNumber === prev)
            ? prev
            : (result.rows[0]?.rowNumber ?? null),
        );
      })
      .catch((e) => {
        if (cancelled) return;
        setRows([]);
        setError(errorMessage(e));
        setState('error');
      });

    return () => {
      cancelled = true;
    };
  }, [
    settings.google.spreadsheetId,
    targetSheet,
    auth.status,
    refreshToken,
    reloadTick,
  ]);

  const selected = rows.find((r) => r.rowNumber === selectedRowNumber) ?? rows[0] ?? null;

  function refresh(): void {
    setReloadTick((v) => v + 1);
  }

  const headerMeta = spreadsheetTitle || settings.google.spreadsheetName || 'Google Таблица';

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Icon name="list" size={14} />
            Лента тренировок
          </div>
          <h1>История и AI-резюме</h1>
          <p className="lead">
            Последние 20 тренировок из целевого листа.{' '}
            {targetSheet ? (
              <>
                Лист <strong>«{targetSheet}»</strong> в таблице «{headerMeta}».
              </>
            ) : (
              'Лист пока не выбран.'
            )}
          </p>
        </div>
        <div className="page-head-meta">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={refresh}
            disabled={
              state === 'loading' ||
              auth.status !== 'authorized' ||
              !settings.google.spreadsheetId ||
              !targetSheet
            }
          >
            {state === 'loading' ? (
              <span className="spinner spinner-dark" aria-hidden="true" />
            ) : (
              <Icon name="refresh" size={15} />
            )}
            Обновить
          </button>
        </div>
      </div>

      {!settings.google.spreadsheetId && (
        <div className="card empty-card">
          <span className="empty-icon">
            <Icon name="sheet" size={26} />
          </span>
          <h2>Таблица-получатель не выбрана</h2>
          <p>Укажите таблицу и лист в настройках — после этого здесь появится лента тренировок.</p>
          <button type="button" className="btn btn-primary" onClick={onGoToSettings}>
            <Icon name="sliders" size={16} />
            Открыть настройки
          </button>
        </div>
      )}

      {settings.google.spreadsheetId && !targetSheet && (
        <div className="card empty-card">
          <span className="empty-icon">
            <Icon name="sheet" size={26} />
          </span>
          <h2>Лист не выбран</h2>
          <p>Для выбранного режима записи не задан лист. Откройте настройки и выберите его.</p>
          <button type="button" className="btn btn-primary" onClick={onGoToSettings}>
            <Icon name="sliders" size={16} />
            Открыть настройки
          </button>
        </div>
      )}

      {settings.google.spreadsheetId &&
        targetSheet &&
        auth.status !== 'authorized' && (
          <div className="card empty-card">
            <span className="empty-icon">
              <Icon name="lock" size={26} />
            </span>
            <h2>Нужен доступ к Google</h2>
            <p>Подключите Google кнопкой в правом верхнем углу, чтобы прочитать лист с тренировками.</p>
          </div>
        )}

      {state === 'error' && (
        <div className="alert alert-error" role="alert">
          <Icon name="alert" size={17} />
          <div>
            {error || 'Не удалось загрузить тренировки.'}{' '}
            <button type="button" className="link-button" onClick={refresh}>
              Повторить
            </button>
          </div>
        </div>
      )}

      {state === 'loading' && (
        <div className="feed-loading card">
          <span className="spinner spinner-lg" aria-hidden="true" />
          <span>Читаю лист Google Sheets…</span>
        </div>
      )}

      {state === 'ready' && missingSheet && (
        <div className="card empty-card">
          <span className="empty-icon">
            <Icon name="sheet" size={26} />
          </span>
          <h2>Лист «{targetSheet}» ещё не создан</h2>
          <p>
            {settings.google.mode === 'separate_sheet'
              ? 'Он появится после первого анализа и записи. Можно также создать его вручную — PWA проверит заголовок.'
              : 'Проверьте имя листа в настройках или создайте его в Google Sheets.'}
          </p>
          <button type="button" className="btn btn-secondary" onClick={onGoToSettings}>
            <Icon name="sliders" size={16} />
            Открыть настройки
          </button>
        </div>
      )}

      {state === 'ready' && !missingSheet && rows.length === 0 && (
        <div className="card empty-card">
          <span className="empty-icon">
            <Icon name="list" size={26} />
          </span>
          <h2>В листе пока нет тренировок</h2>
          <p>Проведите первый анализ и запишите результат — он появится здесь.</p>
        </div>
      )}

      {state === 'ready' && !missingSheet && rows.length > 0 && (
        <div className="feed-layout">
          <div className="feed-list">
            {rows.map((row) => {
              const active = selected?.rowNumber === row.rowNumber;
              return (
                <button
                  key={row.rowNumber}
                  type="button"
                  className={`feed-item ${active ? 'is-active' : ''}`}
                  onClick={() => setSelectedRowNumber(row.rowNumber)}
                >
                  <div className="feed-item-top">
                    <strong>{formatTrainingDate(row.date, row.startTime)}</strong>
                    <span className="feed-item-arrow">
                      <Icon name="chevron" size={15} />
                    </span>
                  </div>
                  <div className="feed-item-meta">
                    <span>{formatDurationCell(row.fields.duration_min)}</span>
                    <span>HR {formatNumber(row.fields.avg_hr, 0)}</span>
                    <span>{formatNumber(row.fields.distance_km, 1)} км</span>
                  </div>
                  <p className={row.summary ? 'feed-item-summary' : 'feed-item-summary muted'}>
                    {row.summary ? truncate(row.summary, 128) : 'Без AI-резюме'}
                  </p>
                </button>
              );
            })}
          </div>
          {selected && <DetailPanel training={selected} />}
        </div>
      )}

      {state === 'ready' && rows.length > 0 && (
        <p className="page-footnote">
          <Icon name="info" size={14} /> В ленту попадает только столбец summary; подробные interval_notes
          видны на экране анализа до записи. Данные читаются из Google Sheets, локальной БД нет.
        </p>
      )}
    </div>
  );
}
