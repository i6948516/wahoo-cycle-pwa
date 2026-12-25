import { describe, expect, it } from 'vitest';
import { buildDataWarnings, computeMetrics } from './metrics';
import type { Sample } from './csv';

const baseTs = Date.UTC(2026, 0, 15, 7, 30, 0);

function makeSamples(): Sample[] {
  const samples: Sample[] = [];
  for (let second = 0; second < 10; second++) {
    samples.push({
      ts: baseTs + second * 1000,
      hr: 130,
      cadence: 80,
      speedKmh: 25,
      distanceKm: 0.2,
      active: true,
    });
  }
  // Пропуск 10 секунд (с 10-й по 19-ю) — пауза.
  for (let second = 20; second < 30; second++) {
    samples.push({
      ts: baseTs + second * 1000,
      hr: 150,
      cadence: 82,
      speedKmh: 25,
      distanceKm: 0.2,
      active: true,
    });
  }
  return samples;
}

const zones = { z1Min: 100, z1Max: 120, z2Max: 140, z3Max: 160 };

describe('computeMetrics', () => {
  it('calculates durations, pause, HR drift, cadence and zones', () => {
    const m = computeMetrics(makeSamples(), { pauseMinSec: 10, zones });

    expect(m.sampleCount).toBe(20);
    expect(m.hrSampleCount).toBe(20);
    expect(m.durationMin).toBeCloseTo(0.5); // 30 секунд с последним сэмплом
    expect(m.activeDurationMin).toBeCloseTo(20 / 60);
    expect(m.pauseCount).toBe(1);
    expect(m.pauseTotalMin).toBeCloseTo(10 / 60);
    expect(m.distanceKm).toBeCloseTo(0.2);

    expect(m.avgHr).toBeCloseTo(140);
    expect(m.avgHrActive).toBeCloseTo(140);
    expect(m.maxHr).toBe(150);
    expect(m.avgCadenceActive).toBeCloseTo(81);
    expect(m.maxCadence).toBe(82);
    expect(m.cadenceStd).toBeCloseTo(1);
    expect(m.cadenceStability).toBeCloseTo(1 - 1 / 81);
    expect(m.avgSpeedKmh).toBeCloseTo(25);
    expect(m.maxSpeedKmh).toBeCloseTo(25);

    expect(m.timeBelowZ1Min).toBeCloseTo(0);
    expect(m.timeInZ1Min).toBeCloseTo(0);
    expect(m.timeInZ2Min).toBeCloseTo(10 / 60);
    expect(m.timeInZ3Min).toBeCloseTo(10 / 60);
    expect(m.timeAboveZ3Min).toBeCloseTo(0);
    expect(m.timeInZ2Pct).toBeCloseTo(50);
    expect(m.timeInZ3Pct).toBeCloseTo(50);
    expect(m.hrDriftBpm).toBeCloseTo(20);
    expect(m.warnings).toHaveLength(0);
  });

  it('puts HR on the right side of zone boundaries', () => {
    const samples: Sample[] = [
      { ts: baseTs, hr: 90, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
      { ts: baseTs + 1000, hr: 100, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
      { ts: baseTs + 2000, hr: 120, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
      { ts: baseTs + 3000, hr: 140, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
      { ts: baseTs + 4000, hr: 160, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
    ];
    const m = computeMetrics(samples, { pauseMinSec: 10, zones });
    expect(m.timeBelowZ1Min).toBeCloseTo(1 / 60);
    expect(m.timeInZ1Min).toBeCloseTo(1 / 60);
    expect(m.timeInZ2Min).toBeCloseTo(1 / 60);
    expect(m.timeInZ3Min).toBeCloseTo(1 / 60);
    expect(m.timeAboveZ3Min).toBeCloseTo(1 / 60);
    expect(m.timeInZ2Pct).toBeCloseTo(20);
  });

  it('does not count short gaps as pauses', () => {
    const samples: Sample[] = [
      { ts: baseTs, hr: 130, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
      { ts: baseTs + 1000, hr: 130, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
      { ts: baseTs + 4000, hr: 130, cadence: 80, speedKmh: 20, distanceKm: 0.1, active: true },
    ];
    const m = computeMetrics(samples, { pauseMinSec: 10, zones });
    expect(m.pauseCount).toBe(0);
    expect(m.pauseTotalMin).toBeCloseTo(0);
  });

  it('flags implausible speed and distance consistency', () => {
    const m = computeMetrics(makeSamples(), { pauseMinSec: 10, zones });
    expect(buildDataWarnings(m, { speedUnit: 'km/h', distanceUnit: 'km' })).toHaveLength(0);

    const warnings = buildDataWarnings(
      { ...m, avgSpeedKmh: 90, maxSpeedKmh: 95, durationMin: 60 },
      { speedUnit: 'km/h', distanceUnit: 'km' },
    );
    expect(warnings.join(' ')).toContain('нереалистично');
    expect(warnings.join(' ')).toContain('не согласуется');
  });
});
