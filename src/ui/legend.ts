import { STALE_AFTER_MIN } from '../contract';
import { append, byId, clear, el } from './dom';
import { cToF, formatClock } from './format';
import { rampTicks } from './chrome';
import { mapNotes } from './mapNotes';
import { extraLineKeys } from './extraLines';
import { openSpaceKeys } from './openSpaceUi';
import { scaleFor, type AppState, type AppStore } from './state';

const tidy = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * The colour ramp (its gradient comes from the colour scale module) with ticks at the coldest and warmest live readings,
 * and the key to the value styles on the map. The key's samples use the sheet's reading colour, not a scale colour, so
 * they read on the sheet in both themes; the ramp above them carries the colours.
 */
export function bindLegend(store: AppStore): void {
  const root = byId('legend');

  const render = (s: AppState) => {
    const scale = scaleFor(s);
    const unitName = s.unit === 'F' ? '°F' : '°C';
    const toDisplay = (c: number | null) => (c === null ? null : s.unit === 'F' ? cToF(c) : c);
    const sum = s.snapshot?.summary;
    const ticks = rampTicks(scale, toDisplay(sum?.minAirC ?? null), toDisplay(sum?.maxAirC ?? null));
    const ramp = el('div', {
      class: 'ramp',
      role: 'img',
      'aria-label': `Colour scale for air temperature from ${tidy(scale.min)} to ${tidy(scale.max)} ${unitName}${ticks ? ', with the coldest and warmest readings marked' : ''}`,
    });
    ramp.style.background = scale.cssGradient();
    if (ticks) {
      for (const f of [ticks.low, ticks.high]) {
        const t = el('span', { class: 'ramp-tick' });
        t.style.left = `${(f * 100).toFixed(1)}%`;
        ramp.appendChild(t);
      }
    }
    const labels = el('div', { class: 'ramp-labels' }, el('span', null, `${tidy(scale.min)}°`), el('span', null, `Air temperature, ${unitName}`), el('span', null, `${tidy(scale.max)}°`));

    const sample = s.unit === 'F' ? '38°' : '3°';
    // eslint-disable-next-line no-irregular-whitespace -- the template text starts with a no-break space on purpose (the gap after the key mark)
    const item = (mark: HTMLElement, text: string, wide = false) => el('div', { class: wide ? 'key-item wide' : 'key-item' }, mark, `  ${text}`);
    const key = el(
      'div',
      { class: 'key' },
      item(el('b', { class: 'k' }, sample), 'citizen station'),
      item(el('b', { class: 'k k-agency' }, sample), 'agency station'),
      item(el('b', { class: 'k' }, `≈ ${sample}`), 'water'),
      item(el('b', { class: 'k k-stale' }, sample), `over ${STALE_AFTER_MIN} min old`),
      item(el('b', { class: 'k' }, `${sample}?`), 'disagrees with its neighbours', true),
      // Only while a station on the map has it, so the key stays short on a day with none.
      s.snapshot?.stations.some((st) => st.positionNotSet) ? item(el('b', { class: 'k k-unplaced' }, sample), 'dashed frame: position not set', true) : null,
      hoodNote(s),
      linesNote(s),
      modelNote(s),
      // The parks and the paper lanes, while they are on.
      ...openSpaceKeys(s),
      // The trails by main use, while they are on.
      ...extraLineKeys(s),
      // A map part that failed to load (the land outside the inner map, the airports): said once, in plain words.
      ...mapNotes(s).map((text) => el('div', { class: 'key-item wide notice' }, text)),
    );

    clear(root);
    append(root, [el('div', { class: 'ramp-block' }, ramp, labels), key]);
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (
      n.snapshot !== p.snapshot ||
      n.unit !== p.unit ||
      n.layers.model !== p.layers.model ||
      n.fieldStatus !== p.fieldStatus ||
      n.field !== p.field ||
      n.layers.hoods !== p.layers.hoods ||
      n.hoodsStatus !== p.hoodsStatus ||
      n.hoodsNote !== p.hoodsNote ||
      n.layers.lines !== p.layers.lines ||
      n.linesStatus !== p.linesStatus ||
      n.outerTerrainNote !== p.outerTerrainNote ||
      n.airportNote !== p.airportNote ||
      n.openSpace !== p.openSpace ||
      n.layers.parks !== p.layers.parks ||
      n.layers.paperLanes !== p.layers.paperLanes ||
      n.layers.trails !== p.layers.trails ||
      n.extraLines !== p.extraLines ||
      n.extraLineNotes !== p.extraLineNotes
    ) {
      render(n);
    }
  });
}

/** One line on the roads and railroads, with a small swatch of each, while they are shown. */
function linesNote(s: AppState): HTMLElement | null {
  if (!s.layers.lines || s.linesStatus !== 'ready') return null;
  return el(
    'div',
    { class: 'key-item wide lines-note' },
    el('span', { class: 'swatch swatch-road', 'aria-hidden': 'true' }),
    'highway',
    el('span', { class: 'swatch swatch-rail', 'aria-hidden': 'true' }),
    'railroad',
  );
}

const HOOD_KEY_TEXT =
  'Flag = area name; it points where the wind blows. The number above the pole is the average of the readings in the area, or an estimate from nearby stations when it starts with ~. With Areas on, single readings are hidden. Grey = no readings to use.';

/**
 * The words for the neighborhood note, or null for none. Nothing while the Neighborhoods layer is off. A shader failure
 * (`failure`, from `hoodFailureNote`) replaces the usual key, because the key describes colours and flags the device could not
 * draw; it shows even while the outlines still load, since the ground shader can fail before they arrive.
 */
export function hoodNoteText(p: { layerOn: boolean; status: AppState['hoodsStatus']; failure: string | null }): string | null {
  if (!p.layerOn) return null;
  if (p.failure) return p.failure;
  return p.status === 'ready' ? HOOD_KEY_TEXT : null;
}

/** The neighborhood flags and averages, while they are shown; or, when a shader failed, what is missing. */
function hoodNote(s: AppState): HTMLElement | null {
  const text = hoodNoteText({ layerOn: s.layers.hoods, status: s.hoodsStatus, failure: s.hoodsNote });
  if (text === null) return null;
  return el('div', { class: s.hoodsNote ? 'key-item wide notice' : 'key-item wide' }, text);
}

/** Words for the ground colouring: always names it an estimate. */
function modelNote(s: AppState): HTMLElement | null {
  if (!s.layers.model) return null;
  if (s.fieldStatus === 'loading' || (s.fieldStatus === 'idle' && !s.field)) {
    return el('div', { class: 'key-item wide' }, 'Model estimate: loading…');
  }
  if (s.fieldStatus === 'error' || !s.field) {
    return el('div', { class: 'key-item wide notice' }, `Model estimate: it could not be loaded${s.fieldError ? ` (${s.fieldError})` : ''}.`);
  }
  return el('div', { class: 'key-item wide' }, `Ground colour is a model estimate (${s.field.provider}, valid ${formatClock(s.field.validAt, true)}), not a measurement.`);
}
