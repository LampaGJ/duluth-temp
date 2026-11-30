/**
 * Pure models for the page chrome: the status line, the LOW / HIGH card, the ramp ticks, the layer chips, the simulated
 * weather settings and the settings sheet's views. No DOM here, so each piece is tested on its own.
 */
import type { Snapshot, Station } from '../contract';
import { meanFromDeg } from '../scene/hoods';
import { toLevel, type Weather } from '../scene/weather';
import { formatClock, formatTemp, type Unit } from './format';
import type { Layers } from './state';
import { POSITION_SHORT_NOTE, stillReadingCount, stillReadingNote } from './summary';

/**
 * `130 live · 1 stale · updated 7:33 PM CST`; the stale part only when there is one. While a first load is still waiting for
 * feeds it reads `82 live so far · still reading 2 feeds` instead, so a partial count is not taken for the full one.
 */
export function statusLine(snapshot: Snapshot): string {
  const stale = snapshot.stations.filter((s) => s.stale).length;
  const live = snapshot.stations.length - stale;
  const reading = stillReadingNote(snapshot.sources);
  const parts = [reading ? `${live} live so far` : `${live} live`];
  if (stale > 0) parts.push(`${stale} stale`);
  parts.push(reading ?? `updated ${formatClock(snapshot.generatedAt, true)}`);
  return parts.join(' · ');
}

export interface CardHalf {
  key: string;
  /** `34°` */
  value: string;
  /** Where it is, in words (never a station name). */
  place: string;
  /** The button's full accessible name. */
  label: string;
}

export interface LowHighCard {
  state: 'loading' | 'empty' | 'ready';
  low: CardHalf | null;
  high: CardHalf | null;
}

/**
 * The LOW / HIGH card. `placeOf` gives the place phrase (`in Piedmont Heights`, `near Superior`, `3 km north of downtown`;
 * see `placePhrase`); a leading "in " is dropped on the card, where space is short, and kept in the spoken name.
 */
export function lowHighCard(snapshot: Snapshot | null, unit: Unit, loading: boolean, placeOf: (st: Station) => string): LowHighCard {
  if (!snapshot) return { state: loading ? 'loading' : 'empty', low: null, high: null };
  const { summary } = snapshot;
  const half = (which: 'Coldest' | 'Warmest', tempC: number | null, key: string | null): CardHalf | null => {
    const st = snapshot.stations.find((s) => s.key === key);
    if (tempC === null || !st) return null;
    const value = formatTemp(tempC, unit);
    const spoken = `${value.replace('°', '')} degrees`;
    if (st.positionNotSet) {
      return { key: st.key, value, place: POSITION_SHORT_NOTE, label: `${which} reading: ${spoken}, at a station with no set position. Show on the map.` };
    }
    const phrase = placeOf(st);
    return { key: st.key, value, place: phrase.replace(/^in /, ''), label: `${which} reading: ${spoken} ${phrase}. Show on the map.` };
  };
  const low = half('Coldest', summary.minAirC, summary.minAirStationKey);
  const high = half('Warmest', summary.maxAirC, summary.maxAirStationKey);
  // A partial snapshot with no reading yet still waits for feeds: "no reading" would be wrong until they have answered.
  const waiting = loading && stillReadingCount(snapshot.sources) > 0;
  return { state: low || high ? 'ready' : waiting ? 'loading' : 'empty', low, high };
}

/** Where the coldest and warmest live readings sit on the ramp (0..1), or null without readings. Values in the display unit. */
export function rampTicks(scale: { min: number; max: number }, low: number | null, high: number | null): { low: number; high: number } | null {
  if (low === null || high === null) return null;
  const span = scale.max - scale.min || 1;
  const at = (v: number) => Math.min(1, Math.max(0, (v - scale.min) / span));
  return { low: at(low), high: at(high) };
}

export interface LayerChip {
  key: keyof Layers;
  /** The checkbox id `controls.ts` binds to. */
  id: string;
  /** Short text on the chip (fits a third of a 320 px screen). */
  label: string;
  /** The full name, for assistive tech and the reason text. */
  name: string;
}

export const LAYER_CHIPS: readonly LayerChip[] = [
  { key: 'agency', id: 'layer-agency', label: 'Agency', name: 'Agency stations' },
  { key: 'citizen', id: 'layer-citizen', label: 'Citizen', name: 'Citizen stations' },
  { key: 'water', id: 'layer-water', label: 'Water', name: 'Water temperatures' },
  { key: 'model', id: 'layer-model', label: 'Model', name: 'Model estimate' },
  { key: 'photo', id: 'layer-photo', label: 'Aerial', name: 'Aerial photo' },
  { key: 'trees', id: 'layer-trees', label: 'Trees', name: 'Tree cover' },
  { key: 'hoods', id: 'layer-hoods', label: 'Areas', name: 'Neighborhoods' },
  { key: 'lines', id: 'layer-lines', label: 'Roads', name: 'Roads and rail' },
  { key: 'buildings', id: 'layer-buildings', label: 'Buildings', name: 'Buildings' },
];

export interface ChipModel {
  label: string;
  name: string;
  on: boolean;
  disabled: boolean;
  /** Why the layer is off for good, or null. */
  reason: string | null;
}

/** One chip: a failed layer is shown off and disabled, with its plain reason. */
export function chipModel(chip: LayerChip, on: boolean, failure: string | null): ChipModel {
  if (failure) return { label: chip.label, name: chip.name, on: false, disabled: true, reason: `${chip.name} are not shown: ${failure}.` };
  return { label: chip.label, name: chip.name, on, disabled: false, reason: null };
}

export type WeatherKind = keyof Weather;

/** The weather with one kind changed; the level is rounded and clamped to 0..3. */
export function setWeatherLevel(w: Readonly<Weather>, kind: WeatherKind, level: unknown): Weather {
  return { ...w, [kind]: toLevel(level) };
}

/** The mean station wind for the falling snow and rain: mean speed, vector-mean direction; null when no station has a direction. */
export function meanWeatherWind(stations: readonly Station[]): { speedMs: number; fromDeg: number } | null {
  const winds = stations.flatMap((s) => (s.wind && s.wind.fromDeg !== null ? [s.wind] : []));
  const fromDeg = meanFromDeg(winds);
  if (fromDeg === null || winds.length === 0) return null;
  const speedMs = winds.reduce((sum, w) => sum + w.speedMs, 0) / winds.length;
  return { speedMs, fromDeg };
}

/** Which view the settings sheet shows. */
export type SheetView = 'closed' | 'settings' | 'table' | 'sources';
export type SheetAction = 'toggle' | 'escape' | 'back' | 'table' | 'sources';

/** The sheet's next view. Escape steps back one level; the menu button opens or closes the whole sheet. */
export function sheetStep(view: SheetView, action: SheetAction): SheetView {
  switch (action) {
    case 'toggle':
      return view === 'closed' ? 'settings' : 'closed';
    case 'escape':
      return view === 'closed' || view === 'settings' ? 'closed' : 'settings';
    case 'back':
      return view === 'closed' ? 'closed' : 'settings';
    case 'table':
    case 'sources':
      return action;
  }
}
