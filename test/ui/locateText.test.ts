import { describe, expect, it } from 'vitest';
import type { LocationState, NearestByCost } from '../../src/ui/locate';
import {
  PRIVACY_NOTE,
  SAME_HEIGHT_M,
  iosDeviceOf,
  permissionWords,
  platformOf,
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

  it('shows only the first line while the ask is young, and adds the slow-ask line after the wait', () => {
    expect(cardContent(input({ state: { status: 'asking' } }))?.lines).toEqual(['Finding your position…']);
    expect(cardContent(input({ state: { status: 'asking', slow: true } }))?.lines).toEqual([
      'Finding your position…',
      'If your phone did not ask for permission, location may be turned off for the browser. Tap the button to stop, check the settings, and try again.',
    ]);
  });

  it('tells a person the phone refused without asking, with the iPhone steps as a numbered list', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 40, permission: 'prompt' }, platform: 'ios', device: 'iPhone' }));
    expect(c?.lines).toEqual(['Your iPhone refused without asking, so location is turned off for Safari or for this site.']);
    expect(c?.steps).toEqual([
      'Open Settings, then Privacy & Security, then Location Services. Turn Location Services on.',
      'In the same list, open Safari Websites and choose Ask Next Time Or When I Share.',
      'In Safari, open the page menu in the address bar, then Website Settings, and set Location to Ask.',
      'Reload this page and tap the button again.',
    ]);
    expect(c?.detail).toBe('Browser reports: location permission not decided.');
    expect(c?.tone).toBe('problem');
    expect(c?.stationKey).toBeNull();
  });

  it('keeps both steps, system step first, when the permission is undecided or unknown and the refusal was instant', () => {
    const both = [
      'Open Settings, then Privacy & Security, then Location Services. Turn Location Services on.',
      'In the same list, open Safari Websites and choose Ask Next Time Or When I Share.',
      'In Safari, open the page menu in the address bar, then Website Settings, and set Location to Ask.',
      'Reload this page and tap the button again.',
    ];
    const stepsFor = (permission?: 'prompt' | 'unknown') =>
      cardContent(input({ state: { status: 'denied', afterMs: 40, ...(permission ? { permission } : {}) }, platform: 'ios', device: 'iPhone' }))?.steps;
    expect([stepsFor('prompt'), stepsFor('unknown'), stepsFor()]).toEqual([both, both, both]);
  });

  it('says the site is allowed but the phone switch for Safari is off, system step first, when permission is granted and the refusal was instant', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 5, permission: 'granted' }, platform: 'ios', device: 'iPhone' }));
    expect(c?.lines).toEqual([
      "Your iPhone refused without asking. This site is allowed to use location, but the phone's location switch for Safari is off.",
    ]);
    expect(c?.steps).toEqual([
      'Open Settings, then Privacy & Security, then Location Services. Make sure it is on, then open Safari Websites and choose While Using the App.',
      'Reload this page and tap the button again.',
    ]);
    expect(c?.detail).toBe('Browser reports: location permission granted.');
    expect(c?.tone).toBe('problem');
  });

  it('says Safari reports location as blocked, site step first, when permission is denied and the refusal was instant', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 5, permission: 'denied' }, platform: 'ios', device: 'iPad' }));
    expect(c?.lines).toEqual([
      "Your iPad refused without asking. Safari reports location as blocked: this site is set to Deny, or the phone's location switch for Safari is off.",
    ]);
    expect(c?.steps).toEqual([
      'In Safari, tap "aA" or the page menu in the address bar, then Website Settings, and set Location to Ask or Allow.',
      'If it still refuses, open Settings, then Privacy & Security, then Location Services. Make sure it is on, then open Safari Websites and choose While Using the App.',
      'Reload this page and tap the button again.',
    ]);
    expect(c?.detail).toBe('Browser reports: location permission blocked.');
  });

  it('words an instant refusal by the answer read BEFORE the request: allowed beforehand means the phone switch is off', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 762, permissionBefore: 'granted', permission: 'denied', code: 1, message: 'User denied Geolocation' }, platform: 'ios', device: 'iPhone' }));
    expect(c?.lines).toEqual([
      "Your iPhone refused without asking. This site is allowed to use location, but the phone's location switch for Safari is off.",
    ]);
    expect(c?.steps).toEqual([
      'Open Settings, then Privacy & Security, then Location Services. Make sure it is on, then open Safari Websites and choose While Using the App.',
      'Reload this page and tap the button again.',
    ]);
    expect(c?.detail).toBe('Browser reports: location permission allowed before the request, blocked after it.');
    expect(c?.errorNote).toBe('Safari said: "User denied Geolocation" (code 1)');
  });

  it('puts both answers in plain words when they differ, and one answer when they agree or only one is known', () => {
    const detail = (state: Partial<Extract<LocationState, { status: 'denied' }>>) =>
      cardContent(input({ state: { status: 'denied', afterMs: 5, ...state }, platform: 'ios' }))?.detail;
    expect(detail({ permissionBefore: 'prompt', permission: 'denied' })).toBe('Browser reports: location permission not decided before the request, blocked after it.');
    expect(detail({ permissionBefore: 'denied', permission: 'granted' })).toBe('Browser reports: location permission blocked before the request, allowed after it.');
    expect(detail({ permissionBefore: 'granted', permission: 'granted' })).toBe('Browser reports: location permission granted.');
    expect(detail({ permissionBefore: 'granted' })).toBe('Browser reports: location permission allowed before the request.');
    expect(detail({ permission: 'denied' })).toBe('Browser reports: location permission blocked.');
    expect(detail({})).toBe('Browser reports: location permission not available.');
  });

  it('uses the answer before the request for the wording even when the answer after it is another', () => {
    const lines = (before: 'granted' | 'prompt' | 'denied') =>
      cardContent(input({ state: { status: 'denied', afterMs: 5, permissionBefore: before, permission: 'denied' }, platform: 'ios' }))?.lines[0];
    expect(lines('granted')).toMatch(/This site is allowed to use location/);
    expect(lines('denied')).toMatch(/Safari reports location as blocked/);
    expect(lines('prompt')).toMatch(/so location is turned off for Safari or for this site/);
  });

  it('falls back to the answer after the request when none was read before it', () => {
    const lines = cardContent(input({ state: { status: 'denied', afterMs: 5, permission: 'granted' }, platform: 'ios' }))?.lines[0];
    expect(lines).toMatch(/This site is allowed to use location/);
  });

  it('keeps the slow-refusal wording whatever the permission says', () => {
    const lines = (permission: 'granted' | 'denied') =>
      cardContent(input({ state: { status: 'denied', afterMs: 3000, permission }, platform: 'ios', device: 'iPhone' }))?.lines;
    expect(lines('granted')).toEqual(lines('denied'));
    expect(lines('granted')?.[0]).toMatch(/You chose not to share/);
  });

  it('leaves the Android and other-browser wording as it was for each permission answer', () => {
    const lines = (platform: 'android' | 'other', permission: 'granted' | 'denied') =>
      cardContent(input({ state: { status: 'denied', afterMs: 40, permission }, platform }))?.lines;
    expect(lines('android', 'granted')).toEqual(lines('android', 'denied'));
    expect(lines('other', 'granted')).toEqual(lines('other', 'denied'));
    expect(lines('android', 'granted')?.[0]).toMatch(/^Your phone refused without asking/);
    expect(lines('other', 'granted')?.[0]).toMatch(/^Your browser refused without asking/);
  });

  it('shows what the browser said under the "Browser reports" line, as plain text with the code', () => {
    const note = (state: LocationState, platform?: 'ios' | 'android' | 'other') => cardContent(input({ state, ...(platform ? { platform } : {}) }))?.errorNote;
    expect(note({ status: 'denied', afterMs: 5, permission: 'granted', code: 1, message: 'User denied Geolocation' }, 'ios')).toBe(
      'Safari said: "User denied Geolocation" (code 1)',
    );
    expect(note({ status: 'denied', afterMs: 5, code: 1, message: 'User denied Geolocation' }, 'android')).toBe('The browser said: "User denied Geolocation" (code 1)');
    expect(note({ status: 'denied', afterMs: 5, code: 1 }, 'ios')).toBe('Safari said: code 1');
    expect(note({ status: 'denied', afterMs: 5, message: '<b>x</b>' }, 'ios')).toBe('Safari said: "<b>x</b>"');
    expect(note({ status: 'denied', afterMs: 5 }, 'ios')).toBeNull();
  });

  it('shows the browser error on the failure card too, with no "Browser reports" line', () => {
    const c = cardContent(input({ state: { status: 'unavailable', reason: 'timeout', code: 3, message: 'Timeout expired' }, platform: 'ios' }));
    expect(c?.errorNote).toBe('Safari said: "Timeout expired" (code 3)');
    expect(c?.detail).toBeNull();
  });

  it('says "iPad" for an iPad', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 40 }, platform: 'ios', device: 'iPad' }));
    expect(c?.lines).toEqual(['Your iPad refused without asking, so location is turned off for Safari or for this site.']);
    expect(c?.steps.length).toBe(4);
  });

  it('gives the Chrome steps on Android for a refusal without a prompt', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 40, permission: 'prompt' }, platform: 'android' }));
    expect(c?.lines).toEqual(['Your phone refused without asking, so location is turned off for the browser or for this site.']);
    expect(c?.steps).toEqual([
      'Tap the lock or tune icon in the address bar, then Permissions, then Location, and choose Allow.',
      "If Location cannot be changed there, turn Location on in the phone's settings.",
      'Reload this page and tap the button again.',
    ]);
    expect(c?.detail).toBe('Browser reports: location permission not decided.');
  });

  it('gives one plain sentence on any other browser for a refusal without a prompt', () => {
    const c = cardContent(input({ state: { status: 'denied', afterMs: 40, permission: 'granted' }, platform: 'other' }));
    expect(c?.lines).toEqual([
      "Your browser refused without asking, so location is blocked for this site. Allow location for this site in the browser's site settings, then tap the button again.",
    ]);
    expect(c?.steps).toEqual([]);
    expect(c?.detail).toBe('Browser reports: location permission granted.');
  });

  it('tells a person who answered the prompt what they chose, and adds the Safari site setting on an iPhone', () => {
    const declined = 'You chose not to share your location. To change that, allow location for this site in your browser settings, then tap the button again.';
    const other = cardContent(input({ state: { status: 'denied', afterMs: 3000, permission: 'denied' }, platform: 'other' }));
    expect(other?.lines).toEqual([declined]);
    expect(other?.steps).toEqual([]);
    const ios = cardContent(input({ state: { status: 'denied', afterMs: 3000 }, platform: 'ios', device: 'iPhone' }));
    expect(ios?.lines).toEqual([declined, 'In Safari, open the page menu in the address bar, then Website Settings, and set Location to Ask.']);
    const android = cardContent(input({ state: { status: 'denied', afterMs: 3000 }, platform: 'android' }));
    expect(android?.lines).toEqual([declined]);
  });

  it('draws the line between the two refusals at the quick limit', () => {
    const lines = (afterMs: number) => cardContent(input({ state: { status: 'denied', afterMs }, platform: 'other' }))?.lines[0] ?? '';
    expect(lines(762)).toMatch(/refused without asking/); // a cold first refusal measured in iOS Safari
    expect(lines(1499)).toMatch(/refused without asking/);
    expect(lines(1500)).toMatch(/You chose not to share/);
  });

  it('turns the browser permission into words', () => {
    expect(permissionWords('granted')).toBe('granted');
    expect(permissionWords('prompt')).toBe('not decided');
    expect(permissionWords('denied')).toBe('blocked');
    expect(permissionWords('unknown')).toBe('not available');
    expect(permissionWords(undefined)).toBe('not available');
  });

  it('puts no list and no browser line on the other cards', () => {
    const states: LocationState[] = [{ status: 'asking' }, { status: 'unavailable', reason: 'timeout' }, tracking()];
    for (const state of states) {
      const c = cardContent(input({ state }));
      expect(c?.steps).toEqual([]);
      expect(c?.detail).toBeNull();
      expect(c?.errorNote).toBeNull();
    }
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
      { status: 'denied', afterMs: 40 },
      { status: 'unavailable', reason: 'timeout' },
      tracking(),
      { status: 'outside', lon: -93, lat: 45, accuracyM: 5, at: NOW },
    ];
    const notes = states.map((state) => cardContent(input({ state }))?.privacy);
    expect(notes).toEqual(states.map(() => PRIVACY_NOTE));
  });
});

describe('platformOf', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

  it('finds an iPhone, an iPad that reports as a Mac with touch, an Android phone and a desktop Mac', () => {
    expect(platformOf(IPHONE, 5)).toBe('ios');
    expect(platformOf(IPAD_AS_MAC, 5)).toBe('ios');
    expect(platformOf(ANDROID, 5)).toBe('android');
    expect(platformOf(IPAD_AS_MAC, 0)).toBe('other');
    expect(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36', 0)).toBe('other');
  });

  it('names the iOS device: iPad for an old iPad agent and for a touch Mac, iPhone otherwise', () => {
    expect(iosDeviceOf(IPHONE, 5)).toBe('iPhone');
    expect(iosDeviceOf(IPAD_AS_MAC, 5)).toBe('iPad');
    expect(iosDeviceOf('Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X) AppleWebKit/605.1.15', 5)).toBe('iPad');
    expect(iosDeviceOf(IPAD_AS_MAC, 0)).toBe('iPhone');
  });
});
