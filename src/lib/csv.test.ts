import { describe, expect, it } from 'vitest';
import { parseWahooCsv, type CsvOptions } from './csv';

const options: CsvOptions = {
  speedUnit: 'm/s',
  distanceUnit: 'm',
  naiveTimestamp: 'utc',
};

function makeCsv(rows: Array<Record<string, string | number>>): string {
  const columns = ['timestamp', 'heart_rate', 'power', 'cadence', 'speed', 'distance'];
  const lines = rows.map((row) => columns.map((c) => String(row[c] ?? '')).join(','));
  return [columns.join(','), ...lines].join('\n');
}

describe('parseWahooCsv', () => {
  it('parses seconds, ignores empty power and converts m/s + meters', () => {
    const csv = makeCsv([
      {
        timestamp: '2026-01-15T07:30:00Z',
        heart_rate: 120,
        power: '',
        cadence: 80,
        speed: 5,
        distance: 1000,
      },
      {
        timestamp: '2026-01-15T07:30:01Z',
        heart_rate: 121,
        power: '',
        cadence: 80,
        speed: 5,
        distance: 1005,
      },
    ]);

    const result = parseWahooCsv(csv, options);
    expect(result.samples).toHaveLength(2);
    expect(result.samples[0].speedKmh).toBeCloseTo(18);
    expect(result.samples[0].distanceKm).toBeCloseTo(1);
    expect(result.samples[0].hr).toBe(120);
    expect(result.samples[0].active).toBe(true);
    expect(result.warnings).toHaveLength(0);
  });

  it('supports km/h and km input units', () => {
    const csv = makeCsv([
      {
        timestamp: '2026-01-15T07:30:00Z',
        heart_rate: 120,
        cadence: 80,
        speed: 18,
        distance: 1,
      },
    ]);

    const result = parseWahooCsv(csv, {
      speedUnit: 'km/h',
      distanceUnit: 'km',
      naiveTimestamp: 'utc',
    });
    expect(result.samples[0].speedKmh).toBeCloseTo(18);
    expect(result.samples[0].distanceKm).toBeCloseTo(1);
  });

  it('handles BOM and a decimal comma', () => {
    const csv =
      '\uFEFFtimestamp,heart_rate,cadence,speed,distance\n' +
      '2026-01-15T07:30:00Z,120,"79,5","5,5","1000,5"\n';
    const result = parseWahooCsv(csv, options);
    expect(result.samples[0].cadence).toBeCloseTo(79.5);
    expect(result.samples[0].speedKmh).toBeCloseTo(19.8);
    expect(result.samples[0].distanceKm).toBeCloseTo(1.0005);
  });

  it('skips bad timestamps and deduplicates by keeping the last row', () => {
    const csv = makeCsv([
      { timestamp: '2026-01-15T07:30:00Z', heart_rate: 120, cadence: 80, speed: 5, distance: 1000 },
      { timestamp: 'bad', heart_rate: 130, cadence: 80, speed: 5, distance: 1005 },
      { timestamp: '2026-01-15T07:30:00Z', heart_rate: 125, cadence: 80, speed: 5, distance: 1010 },
    ]);

    const result = parseWahooCsv(csv, options);
    expect(result.samples).toHaveLength(1);
    expect(result.samples[0].hr).toBe(125);
    expect(result.warnings.join(' ')).toContain('некорректным timestamp');
    expect(result.warnings.join(' ')).toContain('дублей timestamp');
  });

  it('fails when required columns are missing', () => {
    const csv = 'timestamp,heart_rate,cadence,speed\n2026-01-15T07:30:00Z,120,80,5\n';
    expect(() => parseWahooCsv(csv, options)).toThrow(/distance/);
  });

  it('marks cadence 0 as inactive but keeps HR', () => {
    const csv = makeCsv([
      { timestamp: '2026-01-15T07:30:00Z', heart_rate: 110, cadence: 0, speed: 0, distance: 1000 },
    ]);
    const result = parseWahooCsv(csv, options);
    expect(result.samples[0].active).toBe(false);
    expect(result.samples[0].hr).toBe(110);
    expect(result.warnings.join(' ')).toContain('каденсом > 0');
  });
});
