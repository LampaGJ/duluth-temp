import { STALE_AFTER_MIN, SUSPECT_DELTA_C } from '../contract';
import { append, byId, clear, el } from './dom';
import { cToF, formatClock } from './format';
import { rampTicks } from './chrome';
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
    const outlier = s.unit === 'F' ? `${Math.round((SUSPECT_DELTA_C * 9) / 5)} °F` : `${SUSPECT_DELTA_C} °C`;
    const item = (mark: HTMLElement, text: string, wide = false) => el('div', { class: wide ? 'key-item wide' : 'key-item' }, mark, `  ${text}`);
    const key = el(
      'div',
      { class: 'key' },
      item(el('b', { class: 'k' }, sample), 'citizen station'),
      item(el('b', { class: 'k k-agency' }, sample), 'agency station'),
      item(el('b', { class: 'k' }, `≈ ${sample}`), 'water'),
      item(el('b', { class: 'k k-stale' }, sample), `over ${STALE_AFTER_MIN} min old`),
      item(el('b', { class: 'k' }, `${sample}?`), `differs from neighbours by over ${outlier}`, true),
      // Only while a station on the map has it, so the key stays short on a day with none.
      s.snapshot?.stations.some((st) => st.positionNotSet) ? item(el('b', { class: 'k k-unplaced' }, sample), 'dashed frame: position not set', true) : null,
      hoodNote(s),
      linesNote(s),
      modelNote(s),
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
      n.layers.lines !== p.layers.lines ||
      n.linesStatus !== p.linesStatus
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

/** The neighborhood flags and averages, while they are shown. */
function hoodNote(s: AppState): HTMLElement | null {
  if (!s.layers.hoods || s.hoodsStatus !== 'ready') return null;
  return el(
    'div',
    { class: 'key-item wide' },
    'Flag = neighborhood name and average; it points where the wind blows. With Neighborhoods on, readings inside a neighborhood are shown as its average. Grey = no readings there.',
  );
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
