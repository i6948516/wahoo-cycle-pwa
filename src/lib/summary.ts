import type { Sample } from './csv';
import type { CycleMetrics } from './metrics';
import type { HrZones } from './types';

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

function round(value: number | null, digits = 1): number | null {
  if (value == null) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function days(minutes: number): number {
  return Number((minutes / 1440).toFixed(8));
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
  zones: HrZones;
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
