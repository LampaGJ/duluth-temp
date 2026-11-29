import { describe, expect, it } from 'vitest';
import {
  LEVELS,
  WEATHER_OFF,
  particlesAllowed,
  skyColour,
  snowCoverAt,
  weatherParams,
  wrapInVolume,
  type Level,
  type Weather,
  type WeatherParams,
} from '../src/scene/weather';
import { stageKey } from '../src/scene/groundStages';
import { makeHoodUniforms } from '../src/scene/hoodOverlay';
import { makeWeatherUniforms } from '../src/scene/weatherGlsl';
import type { ForestUniforms } from '../src/scene/forest';

const ALL: Weather[] = [];
for (const snow of LEVELS) for (const rain of LEVELS) for (const fog of LEVELS) ALL.push({ snow, rain, fog });

const up = (l: Level): Level => Math.min(3, l + 1) as Level;

describe('weather level table', () => {
  it('gives the neutral values exactly when every level is off', () => {
    const p = weatherParams(WEATHER_OFF);
    expect(p).toEqual({
      fogDensity: 0,
      fogFalloffKm: p.fogFalloffKm,
      haze: 0,
      overcast: 0,
      snowCover: 0,
      treeSnow: 0,
      roofSnow: 0,
      roadSnow: 0,
      wetness: 0,
      snowCount: 0,
      snowFall: 0,
      flakePx: p.flakePx,
      rainCount: 0,
      rainFall: 0,
      streakLength: 0,
    } satisfies WeatherParams);
    expect(p.fogFalloffKm).toBeGreaterThan(0);
  });

  it('never decreases any effect when one level goes up, over every combination', () => {
    const keys = ['fogDensity', 'haze', 'overcast', 'wetness'] as const;
    let offenders = 0;
    for (const w of ALL) {
      const p = weatherParams(w);
      for (const axis of ['snow', 'rain', 'fog'] as const) {
        const q = weatherParams({ ...w, [axis]: up(w[axis]) });
        for (const k of keys) if (q[k] < p[k] - 1e-12) offenders++;
      }
      // Snow's own effects grow with snow, rain's with rain.
      const s = weatherParams({ ...w, snow: up(w.snow) });
      if (s.snowCover < p.snowCover || s.snowCount < p.snowCount || s.roofSnow < p.roofSnow || s.treeSnow < p.treeSnow) offenders++;
      const r = weatherParams({ ...w, rain: up(w.rain) });
      if (r.rainCount < p.rainCount || r.streakLength < p.streakLength || r.wetness < p.wetness) offenders++;
    }
    expect(offenders).toBe(0);
  });

  it('keeps fog out of the particles and cover, and the particles out of fog-only weather', () => {
    const p = weatherParams({ snow: 0, rain: 0, fog: 3 });
    expect([p.snowCount, p.rainCount, p.snowCover, p.wetness]).toEqual([0, 0, 0, 0]);
    expect(p.fogDensity).toBeGreaterThan(weatherParams({ snow: 0, rain: 0, fog: 1 }).fogDensity);
  });

  it('turns snow with rain into sleet: fewer flakes, shorter streaks, thinner cover', () => {
    const snow = weatherParams({ snow: 2, rain: 0, fog: 0 });
    const rain = weatherParams({ snow: 0, rain: 2, fog: 0 });
    const sleet = weatherParams({ snow: 2, rain: 2, fog: 0 });
    expect(sleet.snowCount).toBeLessThan(snow.snowCount);
    expect(sleet.snowCount).toBeGreaterThan(0);
    expect(sleet.streakLength).toBeLessThan(rain.streakLength);
    expect(sleet.snowCover).toBeLessThan(snow.snowCover);
    expect(sleet.wetness).toBeGreaterThan(0);
  });

  it('lets the strongest level drive the overcast', () => {
    expect(weatherParams({ snow: 1, rain: 0, fog: 3 }).overcast).toBe(weatherParams({ snow: 0, rain: 0, fog: 3 }).overcast);
    expect(weatherParams({ snow: 3, rain: 1, fog: 1 }).overcast).toBe(weatherParams({ snow: 3, rain: 0, fog: 0 }).overcast);
  });
});

describe('sky colour', () => {
  const blue: [number, number, number] = [0x87 / 255, 0xce / 255, 0xeb / 255];
  const lum = (c: readonly number[]) => 0.299 * (c[0] ?? 0) + 0.587 * (c[1] ?? 0) + 0.114 * (c[2] ?? 0);
  const sat = (c: readonly number[]) => Math.max(...c) - Math.min(...c);

  it('is the page sky exactly with weather off', () => {
    expect(skyColour(blue, WEATHER_OFF)).toEqual(blue);
  });

  it('greys toward the weather colour as the level rises, for each kind', () => {
    let offenders = 0;
    for (const axis of ['snow', 'rain', 'fog'] as const) {
      let prev = sat(blue);
      for (const l of [1, 2, 3] as const) {
        const s = sat(skyColour(blue, { ...WEATHER_OFF, [axis]: l }));
        if (!(s < prev)) offenders++;
        prev = s;
      }
    }
    expect(offenders).toBe(0);
  });

  it('is pale for snow, darker for rain and flat light grey for fog', () => {
    const snow = skyColour(blue, { snow: 3, rain: 0, fog: 0 });
    const rain = skyColour(blue, { snow: 0, rain: 3, fog: 0 });
    const fog = skyColour(blue, { snow: 0, rain: 0, fog: 3 });
    expect(lum(snow)).toBeGreaterThan(lum(fog));
    expect(lum(fog)).toBeGreaterThan(lum(rain));
    expect(sat(fog)).toBeLessThan(0.05);
  });
});

describe('particle volume wrap', () => {
  it('always lands a point inside the volume around its centre', () => {
    const c = { x: 3.2, y: 1.1, z: -7.5 };
    const size = 2.5;
    let outside = 0;
    for (let i = 0; i < 2000; i++) {
      const p = { x: (i * 7.31) % 400 - 200, y: (i * 3.17) % 90 - 45, z: (i * 1.13) % 300 - 150 };
      const q = wrapInVolume(p, c, size);
      for (const k of ['x', 'y', 'z'] as const) if (Math.abs(q[k] - c[k]) > size / 2 + 1e-9) outside++;
    }
    expect(outside).toBe(0);
  });

  it('is continuous across the wrap: a point leaving one face enters at the opposite face', () => {
    const c = { x: 0, y: 0, z: 0 };
    const size = 2;
    let jumps = 0;
    let prev = wrapInVolume({ x: 0, y: 0, z: 0 }, c, size);
    for (let i = 1; i <= 400; i++) {
      const t = i * 0.01;
      const q = wrapInVolume({ x: t, y: -0.5 * t, z: 0 }, c, size);
      for (const k of ['x', 'y'] as const) {
        const d = q[k] - prev[k];
        // A step is either small, or exactly one volume size (the wrap), never anything else.
        const ok = Math.abs(d) < 0.02 || Math.abs(Math.abs(d) - size) < 0.02;
        if (!ok) jumps++;
      }
      prev = q;
    }
    expect(jumps).toBe(0);
  });
});

describe('snow cover by level and slope', () => {
  const covers = [1, 2, 3].map((l) => weatherParams({ snow: l as Level, rain: 0, fog: 0 }).snowCover);

  it('is exactly zero with no snow, whatever the slope and noise', () => {
    let offenders = 0;
    for (let s = 0; s <= 90; s += 5) for (let n = 0; n <= 1; n += 0.1) if (snowCoverAt(0, s, n) !== 0) offenders++;
    expect(offenders).toBe(0);
  });

  it('grows with the level and shrinks with the slope', () => {
    let offenders = 0;
    for (let s = 0; s <= 80; s += 5) {
      for (let n = 0; n <= 1.0001; n += 0.05) {
        const a = covers.map((c) => snowCoverAt(c, s, n));
        if ((a[0] ?? 0) > (a[1] ?? 0) || (a[1] ?? 0) > (a[2] ?? 0)) offenders++;
        const steeper = snowCoverAt(covers[2] ?? 1, s + 5, n);
        if (steeper > (a[2] ?? 0) + 1e-12) offenders++;
      }
    }
    expect(offenders).toBe(0);
  });

  it('whitens flat ground at max, leaves steep faces mostly bare, and only dusts at min', () => {
    const max = covers[2] ?? 1;
    const min = covers[0] ?? 0;
    expect(snowCoverAt(max, 2, 0.5)).toBeGreaterThan(0.95);
    expect(snowCoverAt(max, 60, 0.5)).toBeLessThan(0.3);
    expect(snowCoverAt(min, 2, 0.5)).toBeLessThan(0.6);
    expect(snowCoverAt(min, 2, 0.5)).toBeGreaterThan(0.1);
  });
});

describe('particlesAllowed', () => {
  it('allows falling particles only with snow or rain and motion allowed', () => {
    expect(particlesAllowed(WEATHER_OFF, false)).toBe(false);
    expect(particlesAllowed({ snow: 0, rain: 0, fog: 3 }, false)).toBe(false);
    expect(particlesAllowed({ snow: 1, rain: 0, fog: 0 }, false)).toBe(true);
    expect(particlesAllowed({ snow: 0, rain: 2, fog: 0 }, false)).toBe(true);
    expect(particlesAllowed({ snow: 3, rain: 3, fog: 3 }, true)).toBe(false);
  });
});

describe('ground stage key with the weather stage', () => {
  it('gives a different key for a different set of stages', () => {
    const forest = {} as ForestUniforms;
    const hood = makeHoodUniforms();
    const weather = makeWeatherUniforms();
    const keys = [
      stageKey({ forest: null, hood: null, weather: null }, 'inner'),
      stageKey({ forest: null, hood: null, weather }, 'inner'),
      stageKey({ forest, hood: null, weather }, 'inner'),
      stageKey({ forest, hood, weather }, 'inner'),
      stageKey({ forest, hood, weather: null }, 'inner'),
      stageKey({ forest: null, hood, weather }, 'inner'),
      stageKey({ forest, hood, weather }, 'outer'),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
