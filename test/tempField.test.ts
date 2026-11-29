import { describe, expect, it } from 'vitest';
import {
  buildField,
  fieldFade,
  FIELD_FADE_END,
  FIELD_FADE_START,
  LAPSE_C_PER_KM,
  modelAt,
  type FieldModel,
} from '../src/scene/tempField';

/** A 5 x 5 model over lon -93..-91, lat 46..47 with the temperature rising 1 C per column (west to east). */
function rampModel(elevM: number | null = 300): FieldModel {
  const lons = [-93, -92.5, -92, -91.5, -91];
  const lats = [46, 46.25, 46.5, 46.75, 47];
  const tempC: number[] = [];
  const elev: (number | null)[] = [];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      tempC.push(c);
      elev.push(elevM);
    }
  }
  return { lats, lons, tempC, elevM: elev };
}

const flat = (t: number): FieldModel => {
  const m = rampModel();
  return { ...m, tempC: m.tempC.map(() => t) };
};

describe('modelAt', () => {
  it('returns the grid value at a grid point', () => {
    expect(modelAt(rampModel(), 46.5, -92, 300)).toBeCloseTo(2, 6);
  });

  it('interpolates smoothly between grid points', () => {
    expect(modelAt(rampModel(), 46.5, -91.75, 300)).toBeCloseTo(2.5, 6);
  });

  it('lowers the temperature with height at the standard lapse rate', () => {
    const atCell = modelAt(flat(5), 46.5, -92, 300);
    const higher = modelAt(flat(5), 46.5, -92, 800);
    expect(atCell - higher).toBeCloseTo(0.5 * LAPSE_C_PER_KM, 6);
  });

  it('applies no height correction when the model has no cell heights', () => {
    const m = flat(5);
    const noElev = { ...m, elevM: m.elevM.map(() => null) };
    expect(modelAt(noElev, 46.5, -92, 800)).toBeCloseTo(5, 6);
  });
});

describe('buildField', () => {
  const at = (lat: number, lon: number) => ({ lat, lon, elevM: 300 });

  it('gives the model where there are no stations', () => {
    const out = buildField(rampModel(), [], [at(46.5, -92), at(46.6, -92.3)]);
    expect(out[0]).toBeCloseTo(2, 6);
    expect(out[1]).toBeCloseTo(modelAt(rampModel(), 46.6, -92.3, 300), 6);
  });

  it('pulls the field to a station reading at the station and not 40 km away', () => {
    const st = { lat: 46.5, lon: -92, tempC: 7, elevM: 300 };
    // 40 km east of the station (1 degree of longitude is about 76.6 km at 46.5 N).
    const far = at(46.5, -92 + 40 / 76.6);
    const out = buildField(flat(2), [st], [at(46.5, -92), far]);
    expect(out[0]).toBeCloseTo(7, 3);
    expect(Math.abs((out[1] as number) - 2)).toBeLessThan(0.05);
  });

  it('falls off smoothly with distance, without a ring', () => {
    const st = { lat: 46.5, lon: -92, tempC: 12, elevM: 300 };
    const pts = Array.from({ length: 30 }, (_, i) => at(46.5, -92 + i / 76.6));
    const out = buildField(flat(2), [st], pts);
    let rises = 0;
    for (let i = 1; i < out.length; i++) if ((out[i] as number) > (out[i - 1] as number) + 1e-9) rises += 1;
    expect(rises).toBe(0);
  });

  it('blends two nearby stations by weight', () => {
    const a = { lat: 46.5, lon: -92, tempC: 4, elevM: 300 };
    const b = { lat: 46.5, lon: -92 + 4 / 76.6, tempC: 8, elevM: 300 };
    const mid = at(46.5, -92 + 2 / 76.6);
    const out = buildField(flat(2), [a, b], [mid]);
    expect(out[0]).toBeGreaterThan(4);
    expect(out[0]).toBeLessThan(8);
    expect(out[0]).toBeCloseTo(6, 1);
  });

  it('measures a station residual against the model at the station height', () => {
    // A station 500 m above the model cell that reads exactly the lapse-corrected model leaves the field as the model.
    const st = { lat: 46.5, lon: -92, tempC: 5 - 0.5 * LAPSE_C_PER_KM, elevM: 800 };
    const out = buildField(flat(5), [st], [at(46.5, -92)]);
    expect(out[0]).toBeCloseTo(5, 6);
  });
});

describe('fieldFade', () => {
  it('is 1 inside the fade, 0 at its end and smooth between', () => {
    const R = 69;
    expect(fieldFade(0, R)).toBe(1);
    expect(fieldFade(FIELD_FADE_START * R, R)).toBe(1);
    expect(fieldFade(FIELD_FADE_END * R, R)).toBe(0);
    expect(fieldFade(R, R)).toBe(0);
    const mid = fieldFade(((FIELD_FADE_START + FIELD_FADE_END) / 2) * R, R);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });
});
