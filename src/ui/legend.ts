import { STALE_AFTER_MIN, SUSPECT_DELTA_C } from '../contract';
import { makeValueLabel } from '../scene/pins';
import { append, byId, clear, el } from './dom';
import { formatClock } from './format';
import { icon } from './icons';
import { scaleFor, type AppState, type AppStore } from './state';

const tidy = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The colour ramp and the key to the value styles on the map. */
export function bindLegend(store: AppStore): void {
  const root = byId('legend');

  const render = (s: AppState) => {
    const scale = scaleFor(s);
    const mid = (scale.min + scale.max) / 2;
    const unitName = s.unit === 'F' ? '°F' : '°C';
    const ramp = el('div', { class: 'ramp', role: 'img', 'aria-label': `Colour scale from ${tidy(scale.min)} to ${tidy(scale.max)} ${unitName}` });
    ramp.style.background = scale.cssGradient();
    const labels = el(
      'div',
      { class: 'ramp-labels' },
      el('span', null, `${tidy(scale.min)}°`),
      el('span', null, `${tidy(mid)}°`),
      el('span', null, `${tidy(scale.max)}°`),
    );
    if (scale.freezingFraction !== null) {
      const tick = el('span', { class: 'freeze' });
      tick.style.left = `${scale.freezingFraction * 100}%`;
      ramp.appendChild(tick);
      // The freezing label sits above the ramp so it never collides with the low/middle/high labels below it.
      const edge = scale.freezingFraction < 0.15 ? ' at-start' : scale.freezingFraction > 0.85 ? ' at-end' : '';
      const label = el('span', { class: `freeze-label${edge}` }, s.unit === 'F' ? '32° freezing' : '0° freezing');
      label.style.left = `${scale.freezingFraction * 100}%`;
      ramp.appendChild(label);
      ramp.classList.add('has-freeze');
    }

    const sample = scale.hexAtDisplay(mid);
    const item = (mark: HTMLElement, text: string) => el('span', { class: 'key-item' }, mark, text);
    const key = el(
      'div',
      { class: 'key' },
      item(makeValueLabel({ variant: 'citizen', text: '38°', scaleHex: sample }), 'plain = citizen'),
      item(makeValueLabel({ variant: 'agency', text: '38°', scaleHex: sample }), 'underlined = agency'),
      item(makeValueLabel({ variant: 'water', text: '38°', scaleHex: sample }), '\u2248 = water'),
      item(makeValueLabel({ variant: 'citizen', text: '38°', scaleHex: sample, stale: true }), `dimmed = older than ${STALE_AFTER_MIN} min`),
      item(makeValueLabel({ variant: 'citizen', text: '38°', scaleHex: sample, suspect: true }), `? = differs from neighbours by over ${SUSPECT_DELTA_C} °C`),
      // Only while a station on the map has it, so the key stays short on a day with none.
      s.snapshot?.stations.some((st) => st.positionNotSet)
        ? item(makeValueLabel({ variant: 'citizen', text: '38°', scaleHex: sample, positionNotSet: true }), 'dashed frame = position not set')
        : null,
    );

    clear(root);
    append(root, [el('div', { class: 'muted' }, icon('thermometer'), `Air temperature, ${unitName}`), ramp, labels, key, hoodNote(s), linesNote(s), modelNote(s)]);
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
    { class: 'muted lines-note' },
    el('span', { class: 'swatch swatch-road', 'aria-hidden': 'true' }),
    'pale band = highway, ',
    el('span', { class: 'swatch swatch-rail', 'aria-hidden': 'true' }),
    'dark band with ties = railroad',
  );
}

/** One line on the neighborhood shading, while it is shown. */
function hoodNote(s: AppState): HTMLElement | null {
  if (!s.layers.hoods || s.hoodsStatus !== 'ready') return null;
  return el('div', { class: 'muted' }, 'Flag = neighborhood name and average; it points where the wind blows. Grey = no readings there.');
}

/** Words for the ground colouring: always names it an estimate. */
function modelNote(s: AppState): HTMLElement | null {
  if (!s.layers.model) return null;
  if (s.fieldStatus === 'loading' || (s.fieldStatus === 'idle' && !s.field)) {
    return el('div', { class: 'muted' }, 'Model estimate layer: loading the estimate…');
  }
  if (s.fieldStatus === 'error' || !s.field) {
    return el('div', { class: 'notice' }, `Model estimate layer: the estimate could not be loaded${s.fieldError ? ` (${s.fieldError})` : ''}.`);
  }
  return el(
    'div',
    { class: 'muted' },
    `Ground colour is a model estimate (${s.field.provider}, valid ${formatClock(s.field.validAt, true)}), not a measurement.`,
  );
}
