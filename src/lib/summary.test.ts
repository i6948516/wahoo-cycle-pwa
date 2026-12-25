import { describe, expect, it } from 'vitest';
import type { Sample } from './csv';
import type { CycleMetrics } from './metrics';
import { buildUserPrompt, buildWindowTable, formatSheetDateTime, metricsToSheetRow } from './summary';

const baseTs = Date.UTC(2026, 0, 15, 7, 30, 0);

function makeSamples(count: number): Sample[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: baseTs + i * 1000,
    hr: 120,
    cadence: 80,
    speedKmh: 25,
    distanceKm: 0.1,
    active: true,
  }));
}

const metrics: CycleMetrics = {
  startTs: baseTs,
  durationMin: 60,
  activeDurationMin: 45,
  pauseCount: 2,
  pauseTotalMin: 5,
  distanceKm: 10,
  sampleCount: 60,
  hrSampleCount: 60,
  avgHr: 135,
  avgHrActive: 137.5,
  maxHr: 155,
  avgCadenceActive: 81,
  maxCadence: 90,
  cadenceStd: 2.5,
  cadenceStability: 0.969,
  avgSpeedKmh: 22.5,
  maxSpeedKmh: 30,
  timeBelowZ1Min: 1,
  timeInZ1Min: 10,
  timeInZ2Min: 20,
  timeInZ3Min: 15,
  timeAboveZ3Min: 5,
  timeInZ2Pct: 33.3,
  timeInZ3Pct: 25,
  hrDriftBpm: 4.2,
  warnings: [],
};

describe('summary helpers', () => {
  it('aggregates 30-second windows', () => {
    const table = buildWindowTable(makeSamples(31));
    const lines = table.split('\n');
    expect(lines[0]).toBe('t_sec|hr|cad|spd_kmh|act_pct');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('0|120|80|25.0|100');
    expect(lines[2]).toBe('30|120|80|25.0|100');
  });

  it('formats sheet date and time in the selected timezone', () => {
    const parts = formatSheetDateTime(baseTs, 'Europe/Moscow');
    expect(parts).toEqual({ date: '2026-01-15', startTime: '10:30:00' });
  });

  it('converts minutes to day fractions and keeps other metrics intact', () => {
    const row = metricsToSheetRow(metrics, 'Резюме', 'Europe/Moscow');
    expect(row.date).toBe('2026-01-15');
    expect(row.start_time).toBe('10:30:00');
    expect(Number(row.duration_min)).toBeCloseTo(60 / 1440);
    expect(Number(row.active_duration_min)).toBeCloseTo(45 / 1440);
    expect(Number(row.pause_total_min)).toBeCloseTo(5 / 1440);
    expect(Number(row.time_in_z2_min)).toBeCloseTo(20 / 1440);
    expect(Number(row.time_above_z3_min)).toBeCloseTo(5 / 1440);
    expect(row.pause_count).toBe(2);
    expect(row.avg_hr).toBe(135);
    expect(row.hr_drift_bpm).toBe(4.2);
    expect(row.summary).toBe('Резюме');
  });

  it('builds an LLM prompt without raw CSV rows', () => {
    const prompt = buildUserPrompt({
      samples: makeSamples(31),
      metrics,
      zones: { z1Min: 100, z1Max: 120, z2Max: 140, z3Max: 160 },
      timeZone: 'Europe/Moscow',
    });
    expect(prompt).toContain('Мощность: не измерялась');
    expect(prompt).toContain('t_sec|hr|cad|spd_kmh|act_pct');
    expect(prompt).toContain('"avg_hr": 135');
    expect(prompt).toContain('Дата и время старта: 2026-01-15 10:30:00');
    expect(prompt.length).toBeLessThan(20_000);
  });
});
