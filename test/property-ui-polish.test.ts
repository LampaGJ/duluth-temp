import { describe, expect, it } from 'vitest';
import { buildIndex, pickAlongRay } from '../src/property/pick';
import { VALUE_RAMP, datasetSummary, lightness, lotsBox, selectedFlags } from '../src/property/rules';
import { fixtureBuildings, fixtureLink, fixtureSidecar, fixtureTable } from './fixtures/property/fixture';

const table = fixtureTable();
const link = fixtureLink();

describe('the value ramp is legible on the ground photo', () => {
  it('keeps both ends of middle lightness: the low end is not pale, the high end is not shadow', () => {
    const lo = lightness(VALUE_RAMP[0] as readonly number[]);
    const hi = lightness(VALUE_RAMP[VALUE_RAMP.length - 1] as readonly number[]);
    expect(lo).toBeGreaterThan(0.3);
    expect(lo).toBeLessThan(0.7);
    expect(hi).toBeGreaterThan(0.3);
    expect(hi).toBeLessThan(0.7);
  });
});

describe('framing an owner', () => {
  it('trims outlying lots when asked, and keeps every lot by default', () => {
    const lots = Array.from({ length: 20 }, (_, i) => i);
    const t = { ...table, cx: table.cx.map((v, i) => (i === 0 ? 100_000 : v)) };
    const all = lotsBox(t, lots);
    const trimmed = lotsBox(t, lots, 0.1);
    expect(all?.maxX).toBe(12_500);
    expect(trimmed && trimmed.maxX < 12_500).toBe(true);
  });
});

describe('the clicked lot', () => {
  it('flags every building on the lot and nothing else', () => {
    const f = selectedFlags(link, 7);
    let on = 0;
    for (const v of f) on += v;
    expect(on).toBe(1);
    expect(f[7]).toBe(1);
    expect(selectedFlags(link, null).every((v) => v === 0)).toBe(true);
  });
});

describe('the one-glance summary', () => {
  it('names lots, owners, licences with their match, the date and the taxpayer caveat', () => {
    const s = fixtureSidecar(table, 160, 'roster');
    const lines = datasetSummary({ ...s, counts: { ...s.counts, licencesActive: 3903, licencesMatchedByPin: 3896, licencesMatchedByAddress: 1 } }).join(' ');
    expect(lines).toContain('36 county lots, 8 owners after grouping, captured 2026-11-30');
    expect(lines).toContain('3,897 of 3,903 active licences matched to a county lot');
    expect(lines).toContain('taxpayer record');
    expect(lines).toContain('manager');
  });
  it('says the stand-in plainly', () => {
    expect(datasetSummary(fixtureSidecar(table, 160, 'stand-in')).join(' ')).toContain('stand-in');
  });
});

describe('picking along the ray', () => {
  const records = fixtureBuildings();
  const ix = buildIndex(records, 2);
  // Buildings stand on ground 0 km, roofs at 0.01 km. A ray coming in low from the west at row 40 hits building 1's west wall
  // (centre x 90, half width 3 px) before it reaches the ground far behind it.
  const ground = () => 0;
  const top = () => 0.01;
  it('takes the first box the ray enters, not the ground point behind it', () => {
    const ray = { x0: 60, y0: 40, y0Km: 0.008, dx: 1, dy: 0, dyKm: -0.0001, tGround: 80 };
    expect(pickAlongRay(ix, ray, ground, top)).toBe(1);
  });
  it('passes over a building the ray clears and gives -1 with no box on the track', () => {
    const high = { x0: 60, y0: 40, y0Km: 0.02, dx: 1, dy: 0, dyKm: -0.0002, tGround: 100 };
    expect(pickAlongRay(ix, high, ground, top)).not.toBe(1);
    const empty = { x0: 5, y0: 5, y0Km: 0.02, dx: 0, dy: 1, dyKm: -0.001, tGround: 20 };
    expect(pickAlongRay(ix, empty, ground, top)).toBe(-1);
  });
});
