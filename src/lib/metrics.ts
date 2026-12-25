import type { DataSettings, HrZones } from './types';
import type { Sample } from './csv';

export type MetricsOptions = {
  pauseMinSec: number;
  zones: HrZones;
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

  const durationSec = (last.ts - first.ts) / 1000 + 1;
  const activeSamples = samples.filter((s) => s.active);
  const activeDurationSec = activeSamples.length;

  const runs = activeRuns(samples);
  let pauseCount = 0;
  let pauseSec = 0;
  for (let i = 1; i < runs.length; i++) {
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
    warnings.push('Нет активных сэмплов (cadence > 0): активные метрики могут быть пустыми.');
  }
  if (!hrCount) {
    warnings.push('Нет валидного HR: зоны, средний и максимальный пульс не рассчитаны.');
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
    warnings.push('Колонка distance пуста: дистанция оценена интегрированием скорости.');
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

/** Подсказки о возможной ошибке единиц/согласованности данных. */
export function buildDataWarnings(
  m: CycleMetrics,
  data: Pick<DataSettings, 'speedUnit' | 'distanceUnit'>,
): string[] {
  const warnings: string[] = [];
  const speed = m.avgSpeedKmh;
  const dist = m.distanceKm;

  if (speed != null && speed > 70) {
    warnings.push(
      `Средняя скорость ${speed.toFixed(1)} км/ч выглядит нереалистично. Проверьте единицы speed (сейчас ${data.speedUnit}) и distance (${data.distanceUnit}) в настройках.`,
    );
  }
  if (m.maxSpeedKmh != null && m.maxSpeedKmh > 110) {
    warnings.push(
      `Максимальная скорость ${m.maxSpeedKmh.toFixed(0)} км/ч выглядит нереалистично — проверьте единицы speed.`,
    );
  }

  if (speed != null && speed > 0 && dist > 0 && m.durationMin > 3) {
    const expectedKm = speed * (m.durationMin / 60);
    const ratio = dist / expectedKm;
    if (ratio > 2 || ratio < 0.5) {
      warnings.push(
        `Дистанция ${dist.toFixed(1)} км не согласуется со средней скоростью ${speed.toFixed(1)} км/ч и длительностью. Проверьте единицы CSV: сейчас speed — ${data.speedUnit}, distance — ${data.distanceUnit}.`,
      );
    }
  }

  return warnings;
}
