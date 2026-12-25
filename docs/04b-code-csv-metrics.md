# 4b. Код: CSV, метрики, 30-секундная сводка

## 4b.1. Парсинг CSV

```ts
// src/lib/csv.ts
import Papa from 'papaparse';

export type SpeedUnit = 'm/s' | 'km/h';
export type DistanceUnit = 'm' | 'km';

export type CsvOptions = {
  speedUnit: SpeedUnit;
  distanceUnit: DistanceUnit;
  naiveTimestamp: 'utc' | 'local';
};

export type Sample = {
  ts: number;                 // миллисекунды UTC
  hr: number | null;
  cadence: number | null;
  speedKmh: number | null;
  distanceKm: number | null;
  active: boolean;            // cadence > 0
};

const REQUIRED = ['timestamp', 'heart_rate', 'cadence', 'speed', 'distance'] as const;

function numberOrNull(value: unknown): number | null {
  const s = String(value ?? '').trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseTimestamp(raw: string, naive: 'utc' | 'local'): number {
  const s = raw.trim().replace(' ', 'T');
  if (!s) return NaN;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const candidate = hasZone ? s : `${s}${naive === 'utc' ? 'Z' : ''}`;
  return Date.parse(candidate);
}

export function parseWahooCsv(
  text: string,
  options: CsvOptions,
): { samples: Sample[]; warnings: string[] } {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  const warnings: string[] = [];
  const fields = new Set(parsed.meta.fields ?? []);
  const missing = REQUIRED.filter((c) => !fields.has(c));
  if (missing.length) {
    throw new Error(`В CSV нет обязательных колонок: ${missing.join(', ')}`);
  }

  if (parsed.errors.length) {
    for (const e of parsed.errors.slice(0, 3)) {
      warnings.push(`CSV, строка ${e.row ?? '?'}: ${e.message}`);
    }
  }

  let badTimestamps = 0;
  const samples: Sample[] = [];

  for (const row of parsed.data) {
    const ts = parseTimestamp(String(row.timestamp ?? ''), options.naiveTimestamp);
    if (!Number.isFinite(ts)) {
      badTimestamps++;
      continue;
    }

    const hrRaw = numberOrNull(row.heart_rate);
    const hr = hrRaw != null && hrRaw > 0 ? hrRaw : null;
    const cadence = numberOrNull(row.cadence);

    const speedRaw = numberOrNull(row.speed);
    const speedKmh =
      speedRaw == null
        ? null
        : options.speedUnit === 'm/s'
          ? speedRaw * 3.6
          : speedRaw;

    const distanceRaw = numberOrNull(row.distance);
    const distanceKm =
      distanceRaw == null
        ? null
        : options.distanceUnit === 'm'
          ? distanceRaw / 1000
          : distanceRaw;

    samples.push({
      ts,
      hr,
      cadence,
      speedKmh,
      distanceKm,
      active: (cadence ?? 0) > 0,
    });
  }

  if (badTimestamps) {
    warnings.push(`Пропущено строк с некорректным timestamp: ${badTimestamps}`);
  }
  if (!samples.length) {
    throw new Error('В CSV не найдено ни одной строки с корректным timestamp');
  }

  samples.sort((a, b) => a.ts - b.ts);

  // Защита от дублей timestamp: оставляем последнюю строку.
  const byTs = new Map<number, Sample>();
  for (const s of samples) byTs.set(s.ts, s);
  const deduped = [...byTs.values()];
  if (deduped.length !== samples.length) {
    warnings.push(`Удалено дублей timestamp: ${samples.length - deduped.length}`);
  }

  const activeCount = deduped.filter((s) => s.active).length;
  if (activeCount === 0) {
    warnings.push('Нет ни одного сэмпла с каденсом > 0: активное время и паузы могут быть посчитаны неверно');
  }
  if (deduped.every((s) => s.hr == null)) {
    warnings.push('В данных нет валидного пульса');
  }

  // Медианный интервал: подсказка о нерегулярности данных.
  const deltas = deduped
    .slice(1)
    .map((s, i) => s.ts - deduped[i].ts)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  if (deltas.length) {
    const median = deltas[Math.floor(deltas.length / 2)];
    if (median > 2000) {
      warnings.push(
        `Медианный интервал между строками ${Math.round(median / 1000)} с; расчёт исходит из 1 сэмпла ≈ 1 с`,
      );
    }
  }

  return { samples: deduped, warnings };
}
```

## 4b.2. Метрики

```ts
// src/lib/metrics.ts
import type { Sample } from './csv';

export type Zones = {
  z1Min: number;
  z1Max: number;
  z2Max: number;
  z3Max: number;
};

export type MetricsOptions = {
  pauseMinSec: number;
  zones: Zones;
};

export type CycleMetrics = {
  startTs: number;
  durationMin: number;
  activeDurationMin: number;
  pauseCount: number;
  pauseTotalMin: number;
  distanceKm: number;
  sampleCount: number;
  hrSampleCount: number;
  avgHr: number | null;
  avgHrActive: number | null;
  maxHr: number | null;
  avgCadenceActive: number | null;
  maxCadence: number | null;
  cadenceStd: number | null;
  cadenceStability: number | null;
  avgSpeedKmh: number | null;
  maxSpeedKmh: number | null;
  timeBelowZ1Min: number;
  timeInZ1Min: number;
  timeInZ2Min: number;
  timeInZ3Min: number;
  timeAboveZ3Min: number;
  timeInZ2Pct: number;
  timeInZ3Pct: number;
  hrDriftBpm: number | null;
  warnings: string[];
};

function validNumbers(values: Array<number | null>): number[] {
  return values.filter((v): v is number => v != null && Number.isFinite(v));
}

function avg(values: Array<number | null>): number | null {
  const xs = validNumbers(values);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function pstdev(xs: number[]): number | null {
  if (!xs.length) return null;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / xs.length;
  return Math.sqrt(variance);
}

/** Активные серии: разрыв > 3 с или неактивный сэмпл начинает новую серию. */
function activeRuns(samples: Sample[]): Array<{ start: number; end: number }> {
  const runs: Array<{ start: number; end: number }> = [];
  let current: { start: number; end: number } | null = null;

  for (const s of samples) {
    if (!s.active) {
      if (current) {
        runs.push(current);
        current = null;
      }
      continue;
    }

    if (!current) {
      current = { start: s.ts, end: s.ts };
    } else if (s.ts - current.end > 3000) {
      runs.push(current);
      current = { start: s.ts, end: s.ts };
    } else {
      current.end = s.ts;
    }
  }

  if (current) runs.push(current);
  return runs;
}

export function computeMetrics(samples: Sample[], options: MetricsOptions): CycleMetrics {
  if (!samples.length) throw new Error('Нет сэмплов для расчёта');

  const warnings: string[] = [];
  const first = samples[0];
  const last = samples[samples.length - 1];

  // 1 сэмпл ≈ 1 с; включаем последний сэмпл.
  const durationSec = (last.ts - first.ts) / 1000 + 1;
  const activeSamples = samples.filter((s) => s.active);
  const activeDurationSec = activeSamples.length;

  const runs = activeRuns(samples);
  let pauseCount = 0;
  let pauseSec = 0;
  for (let i = 1; i < runs.length; i++) {
    // Минус 1 с: последний сэмпл предыдущей серии уже учтён как активная секунда.
    const gapSec = Math.max(0, (runs[i].start - runs[i - 1].end) / 1000 - 1);
    if (gapSec >= options.pauseMinSec) {
      pauseCount++;
      pauseSec += gapSec;
    }
  }

  const hrSamples = samples.filter((s) => s.hr != null);
  const hrValues = hrSamples.map((s) => s.hr as number);

  const z = options.zones;
  let below = 0;
  let z1 = 0;
  let z2 = 0;
  let z3 = 0;
  let above = 0;
  for (const hr of hrValues) {
    if (hr < z.z1Min) below++;
    else if (hr < z.z1Max) z1++;
    else if (hr < z.z2Max) z2++;
    else if (hr < z.z3Max) z3++;
    else above++;
  }
  const hrCount = hrValues.length;

  const activeHr = activeSamples.filter((s) => s.hr != null);
  const midTs = first.ts + (last.ts - first.ts) / 2;
  const firstHalfHr = activeHr.filter((s) => s.ts <= midTs).map((s) => s.hr as number);
  const secondHalfHr = activeHr.filter((s) => s.ts > midTs).map((s) => s.hr as number);
  const hrDriftBpm =
    firstHalfHr.length && secondHalfHr.length
      ? secondHalfHr.reduce((a, b) => a + b, 0) / secondHalfHr.length -
        firstHalfHr.reduce((a, b) => a + b, 0) / firstHalfHr.length
      : null;

  const cadencesActive = validNumbers(activeSamples.map((s) => s.cadence));
  const cadenceStd = pstdev(cadencesActive);
  const avgCadenceActive = avg(activeSamples.map((s) => s.cadence));
  const cadenceStability =
    cadenceStd != null && avgCadenceActive != null && avgCadenceActive > 0
      ? Math.max(0, 1 - cadenceStd / avgCadenceActive)
      : null;

  const speeds = validNumbers(samples.map((s) => s.speedKmh));
  const avgSpeedKmh = avg(samples.map((s) => s.speedKmh));
  const maxSpeedKmh = speeds.length ? Math.max(...speeds) : null;

  const cadenceAll = validNumbers(samples.map((s) => s.cadence));
  const maxCadence = cadenceAll.length ? Math.max(...cadenceAll) : null;
  const maxHr = hrValues.length ? Math.max(...hrValues) : null;

  if (!activeSamples.length) {
    warnings.push('Нет активных сэмплов (cadence > 0): активные метрики могут быть пустыми');
  }
  if (!hrCount) {
    warnings.push('Нет валидного HR: зоны, средний и максимальный пульс не рассчитаны');
  }

  let distanceKm: number | null = null;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i].distanceKm != null) {
      distanceKm = samples[i].distanceKm;
      break;
    }
  }
  if (distanceKm == null) {
    distanceKm = samples.reduce((km, s) => km + (s.speedKmh ?? 0) / 3600, 0);
    warnings.push('Колонка distance пуста: дистанция оценена интегрированием скорости');
  }

  return {
    startTs: first.ts,
    durationMin: durationSec / 60,
    activeDurationMin: activeDurationSec / 60,
    pauseCount,
    pauseTotalMin: pauseSec / 60,
    distanceKm,
    sampleCount: samples.length,
    hrSampleCount: hrCount,
    avgHr: avg(samples.map((s) => s.hr)),
    avgHrActive: avg(activeSamples.map((s) => s.hr)),
    maxHr,
    avgCadenceActive,
    maxCadence,
    cadenceStd,
    cadenceStability,
    avgSpeedKmh,
    maxSpeedKmh,
    timeBelowZ1Min: below / 60,
    timeInZ1Min: z1 / 60,
    timeInZ2Min: z2 / 60,
    timeInZ3Min: z3 / 60,
    timeAboveZ3Min: above / 60,
    timeInZ2Pct: hrCount ? (z2 / hrCount) * 100 : 0,
    timeInZ3Pct: hrCount ? (z3 / hrCount) * 100 : 0,
    hrDriftBpm,
    warnings,
  };
}
```

## 4b.3. 30-секундные окна

```ts
// src/lib/summary.ts
import type { Sample } from './csv';

const WINDOW_MS = 30_000;

function validNumbers(values: Array<number | null>): number[] {
  return values.filter((v): v is number => v != null && Number.isFinite(v));
}

function avg(values: Array<number | null>): number | null {
  const xs = validNumbers(values);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function fmt(value: number | null, digits: number): string {
  return value == null ? '' : value.toFixed(digits);
}

export function buildWindowTable(samples: Sample[]): string {
  if (!samples.length) return 't_sec|hr|cad|spd_kmh|act_pct';

  const t0 = samples[0].ts;
  const buckets = new Map<number, Sample[]>();

  for (const s of samples) {
    const idx = Math.floor((s.ts - t0) / WINDOW_MS);
    const bucket = buckets.get(idx) ?? [];
    bucket.push(s);
    buckets.set(idx, bucket);
  }

  const lines = ['t_sec|hr|cad|spd_kmh|act_pct'];
  for (const [idx, xs] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    const activeXs = xs.filter((s) => s.active);
    const hr = avg(xs.map((s) => s.hr));
    const cad = avg(activeXs.map((s) => s.cadence));
    const spd = avg(xs.map((s) => s.speedKmh));
    const actPct = Math.round((activeXs.length / xs.length) * 100);
    lines.push([idx * 30, fmt(hr, 0), fmt(cad, 0), fmt(spd, 1), String(actPct)].join('|'));
  }

  return lines.join('\n');
}
```

## 4b.4. Пользовательский промпт из метрик

```ts
// src/lib/summary.ts (продолжение)
import type { CycleMetrics, Zones } from './metrics';

function round(value: number | null, digits = 1): number | null {
  return value == null ? null : Number(value.toFixed(digits));
}

function days(minutes: number): number {
  return Number((minutes / 1440).toFixed(8));
}

export function formatSheetDateTime(
  ts: number,
  timeZone: string,
): { date: string; startTime: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ts));

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    startTime: `${get('hour')}:${get('minute')}:${get('second')}`,
  };
}

export function buildUserPrompt(args: {
  samples: Sample[];
  metrics: CycleMetrics;
  zones: Zones;
  timeZone: string;
}): string {
  const { samples, metrics: m, zones, timeZone } = args;
  const { date, startTime } = formatSheetDateTime(m.startTs, timeZone);

  const totals = {
    avg_hr: round(m.avgHr),
    avg_hr_active: round(m.avgHrActive),
    max_hr: round(m.maxHr, 0),
    avg_cadence_active: round(m.avgCadenceActive),
    max_cadence: round(m.maxCadence, 0),
    cadence_std: round(m.cadenceStd, 2),
    cadence_stability: round(m.cadenceStability, 3),
    avg_speed_kmh: round(m.avgSpeedKmh),
    max_speed_kmh: round(m.maxSpeedKmh),
    time_below_z1_min: round(m.timeBelowZ1Min),
    time_in_z1_min: round(m.timeInZ1Min),
    time_in_z2_min: round(m.timeInZ2Min),
    time_in_z3_min: round(m.timeInZ3Min),
    time_above_z3_min: round(m.timeAboveZ3Min),
    time_in_z2_pct: round(m.timeInZ2Pct),
    time_in_z3_pct: round(m.timeInZ3Pct),
    hr_drift_bpm: round(m.hrDriftBpm),
  };

  return `Проанализируй тренировку.

МЕТАДАННЫЕ
- Дата и время старта: ${date} ${startTime} (${timeZone})
- Длительность: ${round(m.durationMin)} мин
- Активная длительность: ${round(m.activeDurationMin)} мин
- Паузы: ${m.pauseCount} шт., ${round(m.pauseTotalMin)} мин
- Дистанция: ${round(m.distanceKm, 2)} км
- Мощность: не измерялась (поле power пустое)
- Пульсовые зоны: Z1 [${zones.z1Min}; ${zones.z1Max}), Z2 [${zones.z1Max}; ${zones.z2Max}), Z3 [${zones.z2Max}; ${zones.z3Max}), выше Z3 >= ${zones.z3Max}, ниже Z1 < ${zones.z1Min} BPM
- Всего сэмплов: ${m.sampleCount}; HR-сэмплов: ${m.hrSampleCount}

ИТОГОВЫЕ МЕТРИКИ (обычные единицы, не доли суток)
${JSON.stringify(totals, null, 2)}

СВОДКА ПО 30-СЕКУНДНЫМ ОКНАМ
${buildWindowTable(samples)}

Верни только JSON по заданной схеме. Тексты — на русском.`;
}

/** Строка для листа: минуты переведены в доли суток. */
export function metricsToSheetRow(
  m: CycleMetrics,
  summary: string,
  timeZone: string,
): Record<string, string | number | null> {
  const { date, startTime } = formatSheetDateTime(m.startTs, timeZone);
  return {
    date,
    start_time: startTime,
    duration_min: days(m.durationMin),
    active_duration_min: days(m.activeDurationMin),
    pause_count: m.pauseCount,
    pause_total_min: days(m.pauseTotalMin),
    distance_km: round(m.distanceKm, 2),
    avg_hr: round(m.avgHr),
    avg_hr_active: round(m.avgHrActive),
    max_hr: round(m.maxHr, 0),
    avg_cadence_active: round(m.avgCadenceActive),
    max_cadence: round(m.maxCadence, 0),
    cadence_std: round(m.cadenceStd, 2),
    cadence_stability: round(m.cadenceStability, 3),
    avg_speed_kmh: round(m.avgSpeedKmh),
    max_speed_kmh: round(m.maxSpeedKmh),
    time_in_z1_min: days(m.timeInZ1Min),
    time_in_z2_min: days(m.timeInZ2Min),
    time_in_z3_min: days(m.timeInZ3Min),
    time_above_z3_min: days(m.timeAboveZ3Min),
    time_below_z1_min: days(m.timeBelowZ1Min),
    time_in_z2_pct: round(m.timeInZ2Pct),
    time_in_z3_pct: round(m.timeInZ3Pct),
    hr_drift_bpm: round(m.hrDriftBpm),
    summary,
  };
}
```

Замечания к коду:

- Код использует **минуты / 1440** только для минутных полей; HR, каденс, скорость, проценты и дрейф не конвертируются.
- `power` не читается вообще; пустое поле не влияет на расчёт.
- `buildUserPrompt` получает обычные единицы, а не доли суток — LLM не должен работать с `0.0417`.
- При изменении определений метрик (например, `cadence_stability` под существующую таблицу) меняется только `metrics.ts`/`metricsToSheetRow`.
