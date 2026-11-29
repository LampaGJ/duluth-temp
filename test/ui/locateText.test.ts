import { describe, expect, it } from 'vitest';
import type { LocationState, NearestByCost } from '../../src/ui/locate';
import {
  PRIVACY_NOTE,
  SAME_HEIGHT_M,
  accuracyWords,
  ageLine,
  cardContent,
  distanceWords,
  groundLine,
  heightWords,
  outsideLine,
  type CardInput,
  type CardStation,
} from '../../src/ui/locateText';

const NOW = 10_000_000;

const station = (name: string, tempC: number): CardStation => ({ key: `k-${name}`, name, headline: { tempC } });

const reach = (over: Partial<NearestByCost<CardStation>> = {}): NearestByCost<CardStation> => ({
  station: station('Lakeside Station', 5),
  horizontalM: 1200,
  elevDiffM: -30,
  bearingDeg: 315,
  compass: 'NW',
  cost: 6000,
  runnerUp: null,
  ...over,
});

const tracking = (extra: Partial<Extract<LocationState, { status: 'tracking' }>> = {}): LocationState => ({
  status: 'tracking',
  lon: -92.06,
  lat: 46.8205,
  accuracyM: 12.4,
  at: NOW - 5_000,
  ...extra,
});

const input = (over: Partial<CardInput> = {}): CardInput => ({
  state: tracking(),
  unit: 'F',
  now: NOW,
  place: 'in Lakeside-Lester Park',
  groundM: 215.2,
  nearest: reach(),
  ...over,
});

describe('small phrases', () => {
  it('writes distances in metres under a kilometre and kilometres above', () => {
    expect(distanceWords(4)).toBe('10 m');
    expect(distanceWords(454)).toBe('450 m');
    expect(distanceWords(996)).toBe('1.0 km');
    expect(distanceWords(1234)).toBe('1.2 km');
    expect(distanceWords(14_400)).toBe('14 km');
  });

  it('calls a height difference under 5 m "the same height", else says higher or lower in whole metres', () => {
    expect(SAME_HEIGHT_M).toBe(5);
    expect(heightWords(0)).toBe('at the same height');
    expect(heightWords(4.9)).toBe('at the same height');
    expect(heightWords(-4.9)).toBe('at the same height');
    expect(heightWords(5)).toBe('5 m higher');
    expect(heightWords(-30.4)).toBe('30 m lower');
    expect(heightWords(151.6)).toBe('152 m higher');
  });

  it('gives the ground in metres and feet', () => {
    expect(groundLine(215.2)).toBe('Ground here: 215 m (706 ft).');
    expect(groundLine(0)).toBe('Ground here: 0 m (0 ft).');
  });

  it('gives accuracy in metres, or kilometres when it is coarse', () => {
    expect(accuracyWords(12.4)).toBe('Position accurate to about 12 m.');
    expect(accuracyWords(0.2)).toBe('Position accurate to about 1 m.');
    expect(accuracyWords(2400)).toBe('Position accurate to about 2.4 km.');
  });

  it('gives the age of a fix only when it is over a minute old', () => {
    expect(ageLine(NOW - 59_000, NOW)).toBeNull();
    expect(ageLine(NOW - 60_000, NOW)).toBe('Last updated 1 min ago.');
    expect(ageLine(NOW - 185_000, NOW)).toBe('Last updated 3 min ago.');
    expect(ageLine(NOW - 3_900_000, NOW)).toBe('Last updated 1 h 5 min ago.');
  });

  it('says how far outside the map a person is, from downtown Duluth', () => {
    expect(outsideLine(-92.1005, 46.7867 - 85 / 111.195)).toBe('You are outside the map area, about 85 km south of downtown Duluth.');
    expect(outsideLine(-93.26, 44.98)).toMatch(/^You are outside the map area, about \d+ km south-west of downtown Duluth\.$/);
  });
});

describe('cardContent', () => {
  it('shows nothing while idle', () => {
    expect(cardContent(input({ state: { status: 'idle' } }))).toBeNull();
  });

  it('says it is looking while asking', () => {
    expect(cardContent(input({ state: { status: 'asking' } }))?.lines).toEqual(['Finding your position…']);
  });

  it('tells a person who refused how to turn location on, in the words of the brief', () => {
    const c = cardContent(input({ state: { status: 'denied' } }));
    expect(c?.lines).toEqual([
      'Location is turned off for this page. To use it, allow location for this site in your browser settings, then tap the button again.',
    ]);
    expect(c?.tone).toBe('problem');
    expect(c?.stationKey).toBeNull();
  });

  it('gives each reason for no position in plain words', () => {
    const reasons = ['no-support', 'timeout', 'position-unavailable'] as const;
    const lines = reasons.map((reason) => cardContent(input({ state: { status: 'unavailable', reason } }))?.lines.join(' '));
    expect(lines).toEqual([
      'This browser cannot share a position, so My location is not available here.',
      'Your position was not found in time. Check that location is turned on for your device, then tap the button to try again.',
      'Your device could not work out where it is. Try again with a clearer view of the sky, or tap the button to retry.',
    ]);
  });

  it('describes a person inside the map: place, ground, nearest reading, accuracy', () => {
    const c = cardContent(input());
    expect(c?.lines).toEqual([
      'You are in Lakeside-Lester Park.',
      'Ground here: 215 m (706 ft).',
      'Nearest reading: 41° at Lakeside Station, 1.2 km north-west and 30 m lower.',
      'Position accurate to about 12 m.',
    ]);
    expect(c?.stationKey).toBe('k-Lakeside Station');
    expect(c?.tone).toBe('info');
  });

  it('follows the unit switch for the temperature', () => {
    const c = cardContent(input({ unit: 'C' }));
    expect(c?.lines[2]).toBe('Nearest reading: 5° at Lakeside Station, 1.2 km north-west and 30 m lower.');
  });

  it('says "at the same height" within 5 m', () => {
    const c = cardContent(input({ nearest: reach({ elevDiffM: 2, horizontalM: 450, bearingDeg: 90 }) }));
    expect(c?.lines[2]).toBe('Nearest reading: 41° at Lakeside Station, 450 m east and at the same height.');
  });

  it('adds "Duluth" when the place is a distance from downtown', () => {
    const c = cardContent(input({ place: '14 km north-west of downtown' }));
    expect(c?.lines[0]).toBe('You are 14 km north-west of downtown Duluth.');
    expect(cardContent(input({ place: 'near Hermantown' }))?.lines[0]).toBe('You are near Hermantown.');
  });

  it('adds the age of a fix older than a minute', () => {
    const c = cardContent(input({ state: tracking({ at: NOW - 200_000 }) }));
    expect(c?.lines.at(-1)).toBe('Last updated 3 min ago.');
    expect(c?.lines.at(-2)).toBe('Position accurate to about 12 m.');
  });

  it('says so when no reading can be matched, and offers no station', () => {
    const c = cardContent(input({ nearest: null }));
    expect(c?.lines[2]).toBe('No station has a fresh air reading right now.');
    expect(c?.stationKey).toBeNull();
  });

  it('leaves out the ground line when the terrain height is unknown', () => {
    const c = cardContent(input({ groundM: null }));
    expect(c?.lines.some((l) => l.startsWith('Ground here'))).toBe(false);
  });

  it('says a person outside the map is outside it, with no nearest reading', () => {
    const c = cardContent(input({ state: { status: 'outside', lon: -92.1005, lat: 46.7867 - 85 / 111.195, accuracyM: 20, at: NOW } }));
    expect(c?.lines).toEqual(['You are outside the map area, about 85 km south of downtown Duluth.']);
    expect(c?.stationKey).toBeNull();
  });

  it('carries the one line of small print in every state, and nothing about it elsewhere', () => {
    expect(PRIVACY_NOTE).toBe('Your position stays on this device.');
    const states: LocationState[] = [
      { status: 'asking' },
      { status: 'denied' },
      { status: 'unavailable', reason: 'timeout' },
      tracking(),
      { status: 'outside', lon: -93, lat: 45, accuracyM: 5, at: NOW },
    ];
    const notes = states.map((state) => cardContent(input({ state }))?.privacy);
    expect(notes).toEqual(states.map(() => PRIVACY_NOTE));
  });
});
