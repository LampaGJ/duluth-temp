import { describe, expect, it } from 'vitest';
import type { Reading, SourceId, SourceReport } from '../../src/contract';
import { buildStations } from '../../src/data/merge';
import { withPositionCounts } from '../../src/data/position';

const NOW = new Date('2026-11-28T17:00:00Z');

function reading(source: SourceId, id: string, name: string, lat: number, lon: number): Reading {
  return {
    id: `${source}:${id}:air`,
    source,
    network: 'test',
    stationId: id,
    stationKey: `${source}:${id}`,
    name,
    lat,
    lon,
    stationElevM: null,
    kind: 'air',
    operator: 'citizen',
    tempC: 1,
    observedAt: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
    sourceUrl: 'https://example.invalid/',
  };
}

function report(source: SourceId, readings: Reading[]): SourceReport {
  return {
    source,
    label: source,
    homepage: 'https://example.invalid/',
    status: 'ok',
    error: null,
    fetchedAt: NOW.toISOString(),
    counts: { stationsInArea: readings.length, withoutTemperature: 0, unreachable: 0, expired: 0 },
    readings,
  };
}

describe('buildStations marks positionNotSet', () => {
  it('sets the flag on a default-point station and on nobody else, leaving the others without the property', () => {
    const stations = buildStations(
      [report('ambient', [reading('ambient', 'a', 'Default One', 46.7867, -92.1005), reading('ambient', 'b', 'Honest', 46.9, -92.2)])],
      NOW,
    );
    const flagged = stations.filter((s) => s.positionNotSet === true).map((s) => s.name);
    const withProperty = stations.filter((s) => 'positionNotSet' in s).map((s) => s.name);
    expect(flagged).toEqual(['Default One']);
    expect(withProperty).toEqual(['Default One']);
  });

  it('flags two differently named stations at the same 5-decimal point, from different sources', () => {
    const stations = buildStations(
      [
        report('ambient', [reading('ambient', 'a', 'Backyard One', 46.81234, -92.01234)]),
        report('nws', [reading('nws', 'b', 'Backyard Two', 46.81234, -92.01234), reading('nws', 'c', 'Lone', 46.7, -92.3)]),
      ],
      NOW,
    );
    expect(stations.filter((s) => s.positionNotSet).map((s) => s.name).sort()).toEqual(['Backyard One', 'Backyard Two']);
  });

  it('does not flag one station that two sources both report at one point', () => {
    const stations = buildStations(
      [
        report('nws', [{ ...reading('nws', 'x', 'Airport', 46.8421, -92.1936), stationKey: 'shared:x' }]),
        report('iem', [{ ...reading('iem', 'x', 'Airport', 46.8421, -92.1936), stationKey: 'shared:x' }]),
      ],
      NOW,
    );
    expect(stations).toHaveLength(1);
    expect(stations[0]).not.toHaveProperty('positionNotSet');
  });
});

describe('withPositionCounts', () => {
  it('adds a count to each source that reports a station with an unset position, and nothing to the rest', () => {
    const reports = [
      report('ambient', [reading('ambient', 'a', 'Default One', 46.7867, -92.1005), reading('ambient', 'b', 'Default Two', 46.78671, -92.10049)]),
      report('nws', [reading('nws', 'c', 'Fine', 46.9, -92.2)]),
    ];
    const out = withPositionCounts(reports, buildStations(reports, NOW));
    expect(out[0]?.positionCounts).toEqual({ notSet: 2 });
    expect(out[1]).toEqual(reports[1]);
    expect(out[1]).not.toHaveProperty('positionCounts');
  });

  it('returns the reports unchanged when no station is affected', () => {
    const reports = [report('nws', [reading('nws', 'c', 'Fine', 46.9, -92.2)])];
    expect(withPositionCounts(reports, buildStations(reports, NOW))).toEqual(reports);
  });

  it('counts a station for a source only when that source reports the flagged position', () => {
    // The station is flagged by its winning source's coordinates; the second source places it elsewhere.
    const a = { ...reading('nws', 'k', 'Mixed', 46.7867, -92.1005), stationKey: 'mix:k' };
    const b = { ...reading('iem', 'k', 'Mixed', 46.9, -92.2), stationKey: 'mix:k' };
    const reports = [report('nws', [a]), report('iem', [b])];
    const out = withPositionCounts(reports, buildStations(reports, NOW));
    expect(out.map((r) => r.positionCounts?.notSet ?? 0)).toEqual([1, 0]);
  });
});
