import Papa from 'papaparse';
import type { DistanceUnit, NaiveTimestampMode, SpeedUnit } from './types';

export type CsvOptions = {
  speedUnit: SpeedUnit;
  distanceUnit: DistanceUnit;
  naiveTimestamp: NaiveTimestampMode;
};

export type Sample = {
  ts: number;
  hr: number | null;
  cadence: number | null;
  speedKmh: number | null;
  distanceKm: number | null;
  active: boolean;
};

export type ParseResult = {
  samples: Sample[];
  warnings: string[];
};

const REQUIRED = ['timestamp', 'heart_rate', 'cadence', 'speed', 'distance'] as const;

function numberOrNull(value: unknown): number | null {
  const s = String(value ?? '').trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseTimestamp(raw: string, naive: NaiveTimestampMode): number {
  const s = raw.trim().replace(' ', 'T');
  if (!s) return NaN;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const candidate = hasZone ? s : `${s}${naive === 'utc' ? 'Z' : ''}`;
  return Date.parse(candidate);
}

export function parseWahooCsv(text: string, options: CsvOptions): ParseResult {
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

  for (const e of parsed.errors.slice(0, 3)) {
    warnings.push(`CSV, строка ${e.row ?? '?'}: ${e.message}`);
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

  if (deduped.every((s) => !s.active)) {
    warnings.push(
      'Нет ни одного сэмпла с каденсом > 0: активное время и паузы могут быть посчитаны неверно.',
    );
  }
  if (deduped.every((s) => s.hr == null)) {
    warnings.push('В данных нет валидного пульса.');
  }

  const deltas = deduped
    .slice(1)
    .map((s, i) => s.ts - deduped[i].ts)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  if (deltas.length) {
    const median = deltas[Math.floor(deltas.length / 2)];
    if (median > 2000) {
      warnings.push(
        `Медианный интервал между строками ${Math.round(median / 1000)} с; расчёт исходит из 1 сэмпла ≈ 1 с.`,
      );
    }
  }

  return { samples: deduped, warnings };
}
