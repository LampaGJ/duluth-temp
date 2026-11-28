import { describe, expect, it } from 'vitest';
import {
  cToF,
  formatAge,
  formatBothUnits,
  formatClock,
  formatCoords,
  formatCoordsPlain,
  formatDistance,
  formatTemp,
  kmToMiles,
  metresToFeet,
} from '../../src/ui/format';

describe('temperature', () => {
  it('converts C to F', () => {
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
    expect(cToF(-40)).toBe(-40);
    expect(cToF(3.4)).toBeCloseTo(38.12, 6);
  });

  it('formats in the chosen unit with the requested decimals', () => {
    expect(formatTemp(3.4, 'F', 0)).toBe('38°');
    expect(formatTemp(3.4, 'F', 1)).toBe('38.1°');
    expect(formatTemp(3.4, 'C', 1)).toBe('3.4°');
    expect(formatTemp(3.4, 'C', 0)).toBe('3°');
  });

  it('uses a true minus sign and never prints negative zero', () => {
    expect(formatTemp(-5, 'C', 0)).toBe('−5°');
    expect(formatTemp(-0.2, 'C', 0)).toBe('0°');
    expect(formatTemp(-17.8, 'F', 0)).toBe('0°'); // -0.04 F
  });

  it('shows both units for the detail card', () => {
    expect(formatBothUnits(3.4)).toBe('38.1 °F · 3.4 °C');
    expect(formatBothUnits(-3.4)).toBe('25.9 °F · −3.4 °C');
  });
});

describe('coordinates', () => {
  it('shows five decimals and a true minus for display', () => {
    expect(formatCoords(46.7867, -92.1005)).toBe('46.78670, −92.10050');
  });

  it('uses a plain hyphen and no space for the clipboard', () => {
    expect(formatCoordsPlain(46.7867, -92.1005)).toBe('46.78670,-92.10050');
  });
});

describe('length', () => {
  it('converts metres to feet and km to miles', () => {
    expect(metresToFeet(100)).toBeCloseTo(328.084, 3);
    expect(kmToMiles(10)).toBeCloseTo(6.2137, 4);
  });

  it('formats a distance in km and miles', () => {
    expect(formatDistance(3.2)).toBe('3.2 km (2.0 mi)');
    expect(formatDistance(0.04)).toBe('0.0 km (0.0 mi)');
  });
});

describe('formatAge', () => {
  const now = new Date('2026-01-15T16:30:00Z');
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

  it('says just now under a minute (and for a clock running ahead)', () => {
    expect(formatAge(ago(0), now)).toBe('just now');
    expect(formatAge(new Date(now.getTime() + 5 * 60_000).toISOString(), now)).toBe('just now');
  });

  it('formats minutes', () => {
    expect(formatAge(ago(9), now)).toBe('9 min ago');
    expect(formatAge(ago(59), now)).toBe('59 min ago');
  });

  it('formats hours and minutes', () => {
    expect(formatAge(ago(125), now)).toBe('2 h 5 min ago');
    expect(formatAge(ago(120), now)).toBe('2 h ago');
    expect(formatAge(ago(60), now)).toBe('1 h ago');
  });

  it('formats days', () => {
    expect(formatAge(ago(24 * 60 + 180), now)).toBe('1 d 3 h ago');
    expect(formatAge(ago(48 * 60), now)).toBe('2 d ago');
  });

  it('returns an unknown marker for an unparsable time', () => {
    expect(formatAge('not a time', now)).toBe('time unknown');
  });
});

describe('formatClock (America/Chicago)', () => {
  it('shows a winter time as CST', () => {
    expect(formatClock('2026-01-15T16:14:00Z', false)).toBe('10:14 AM');
    expect(formatClock('2026-01-15T16:14:00Z', true)).toBe('10:14 AM CST');
  });

  it('shows a summer time as CDT', () => {
    expect(formatClock('2026-07-15T15:05:00Z', true)).toBe('10:05 AM CDT');
  });

  it('shows afternoon with PM', () => {
    expect(formatClock('2026-01-15T21:30:00Z', false)).toBe('3:30 PM');
  });

  it('returns an unknown marker for an unparsable time', () => {
    expect(formatClock('nope', true)).toBe('time unknown');
  });
});
