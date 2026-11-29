import { describe, expect, it } from 'vitest';
import type { Wind } from '../../src/contract';
import { formatHoodWind, formatWindCompact, formatWindLine, formatWindSpeed, windAgeDiffers, windUnit } from '../../src/ui/format';

const wind = (speedMs: number, fromDeg: number | null, gustMs: number | null = null): Wind => ({
  speedMs,
  fromDeg,
  gustMs,
  observedAt: '2026-11-28T17:00:00Z',
});

describe('windUnit: the page unit switch picks the wind unit', () => {
  it('is mph with Fahrenheit and km/h with Celsius', () => {
    expect(windUnit('F')).toBe('mph');
    expect(windUnit('C')).toBe('km/h');
  });
});

describe('formatWindSpeed', () => {
  it('converts metres per second to a whole number of the unit', () => {
    expect(formatWindSpeed(6, 'F')).toBe('13 mph'); // 13.4
    expect(formatWindSpeed(6, 'C')).toBe('22 km/h'); // 21.6
    expect(formatWindSpeed(0, 'F')).toBe('0 mph');
  });
});

describe('formatWindLine (station detail)', () => {
  it('words speed, direction, gust and the Beaufort word in miles per hour', () => {
    expect(formatWindLine(wind(6, 315, 9), 'F')).toBe('Wind: 13 mph from the north-west, gusts 20 mph (moderate breeze)');
  });

  it('uses kilometres per hour when the page shows Celsius', () => {
    expect(formatWindLine(wind(6, 315, 9), 'C')).toBe('Wind: 22 km/h from the north-west, gusts 32 km/h (moderate breeze)');
  });

  it('leaves out the gust when there is none, or when it rounds to the same number', () => {
    expect(formatWindLine(wind(6, 0), 'F')).toBe('Wind: 13 mph from the north (moderate breeze)');
    expect(formatWindLine(wind(6, 90, 6.02), 'F')).toBe('Wind: 13 mph from the east (moderate breeze)');
  });

  it('says calm and nothing else for a calm wind, even with a stray gust or direction', () => {
    expect(formatWindLine(wind(0.1, null), 'F')).toBe('Wind: calm');
    expect(formatWindLine(wind(0.2, 90, 1), 'C')).toBe('Wind: calm');
  });

  it('says so when the direction is not reported', () => {
    expect(formatWindLine(wind(1.8, null), 'F')).toBe('Wind: 4 mph, direction not reported (light breeze)');
    expect(formatWindLine(wind(1.8, null, 4), 'F')).toBe('Wind: 4 mph, direction not reported, gusts 9 mph (light breeze)');
  });
});

describe('windAgeDiffers: the wind is dated only when its time is more than 10 minutes from the temperature', () => {
  const t = '2026-11-28T17:00:00Z';
  it('is false within 10 minutes either way, including exactly 10', () => {
    expect(windAgeDiffers(t, t)).toBe(false);
    expect(windAgeDiffers('2026-11-28T16:50:00Z', t)).toBe(false);
    expect(windAgeDiffers('2026-11-28T17:10:00Z', t)).toBe(false);
  });
  it('is true beyond 10 minutes, older or newer', () => {
    expect(windAgeDiffers('2026-11-28T16:49:00Z', t)).toBe(true);
    expect(windAgeDiffers('2026-11-28T17:11:00Z', t)).toBe(true);
  });
  it('is false when a time cannot be read, so no wrong age is shown', () => {
    expect(windAgeDiffers('nonsense', t)).toBe(false);
  });
});

describe('formatWindCompact (readings table)', () => {
  it('is speed and a compass abbreviation', () => {
    expect(formatWindCompact(wind(6, 315), 'F')).toBe('13 mph NW');
    expect(formatWindCompact(wind(6, 315), 'C')).toBe('22 km/h NW');
    expect(formatWindCompact(wind(6, 90), 'F')).toBe('13 mph E');
    expect(formatWindCompact(wind(6, 202), 'F')).toBe('13 mph S');
  });
  it('is just the speed with no direction, "calm" when calm, and empty when there is no wind', () => {
    expect(formatWindCompact(wind(1.8, null), 'F')).toBe('4 mph');
    expect(formatWindCompact(wind(0.1, null), 'F')).toBe('calm');
    expect(formatWindCompact(null, 'F')).toBe('');
    expect(formatWindCompact(undefined, 'C')).toBe('');
  });
  it('gives each of the eight points its short form', () => {
    const points = [0, 45, 90, 135, 180, 225, 270, 315].map((d) => formatWindCompact(wind(5, d), 'F').split(' ')[2]);
    expect(points).toEqual(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
  });
});

describe('formatHoodWind (neighborhood table)', () => {
  it('uses the compact form for a neighborhood wind and "no wind data" without one', () => {
    expect(formatHoodWind({ speedMs: 3.6, fromDeg: 270, gustMs: null }, 'F')).toBe('8 mph W');
    expect(formatHoodWind({ speedMs: 3.6, fromDeg: 270, gustMs: null }, 'C')).toBe('13 km/h W');
    expect(formatHoodWind({ speedMs: 0, fromDeg: null, gustMs: null }, 'F')).toBe('calm');
    expect(formatHoodWind(undefined, 'F')).toBe('no wind data');
  });
});
