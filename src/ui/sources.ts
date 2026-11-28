import { byId, clear, el } from './dom';
import { formatClock } from './format';
import type { AppState, AppStore } from './state';
import { sourcesSummary } from './summary';

/** The sources panel: one row per source, the model provider, and the attributions. */
export function bindSources(store: AppStore, terrainAttribution: string | null): void {
  const summary = byId('sources-summary');
  const body = byId('sources-body');

  const render = (s: AppState) => {
    const sources = s.snapshot?.sources ?? [];
    summary.textContent = sourcesSummary(sources);
    clear(body);

    for (const src of sources) {
      const c = src.counts;
      body.appendChild(
        el(
          'div',
          { class: 'source-row' },
          el('span', { class: `dot ${src.status}`, role: 'img', 'aria-label': src.status === 'ok' ? 'working' : 'failed' }),
          el('a', { href: src.homepage, target: '_blank', rel: 'noopener noreferrer' }, src.label),
          el(
            'span',
            { class: 'detail-line' },
            `${src.readings.length} readings · ${c.withoutTemperature} without temperature · ${c.unreachable} unreachable · ${c.expired} expired`,
          ),
          src.error ? el('span', { class: 'error-line' }, src.error) : null,
        ),
      );
    }

    if (s.fieldStatus === 'ready' && s.field) {
      body.appendChild(
        el(
          'div',
          { class: 'source-row' },
          el('span', { class: 'dot ok', role: 'img', 'aria-label': 'working' }),
          el('a', { href: s.field.homepage, target: '_blank', rel: 'noopener noreferrer' }, `${s.field.provider} (model estimate)`),
          el('span', { class: 'detail-line' }, `Grid of ${s.field.cols} × ${s.field.rows} estimates, valid ${formatClock(s.field.validAt, true)}`),
        ),
      );
    } else if (s.fieldStatus === 'error') {
      body.appendChild(
        el(
          'div',
          { class: 'source-row' },
          el('span', { class: 'dot error', role: 'img', 'aria-label': 'failed' }),
          el('span', null, 'Model estimate provider'),
          el('span', { class: 'error-line' }, s.fieldError ?? 'The model estimate could not be loaded.'),
        ),
      );
    }

    body.appendChild(
      el(
        'div',
        { class: 'fineprint' },
        terrainAttribution ? el('p', null, terrainAttribution) : el('p', null, 'Terrain data did not load.'),
        el('p', null, 'Model estimate: Open-Meteo (CC BY 4.0)'),
        el('p', null, 'Citizen station readings are unverified.'),
      ),
    );
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (n.snapshot !== p.snapshot || n.fieldStatus !== p.fieldStatus || n.field !== p.field || n.fieldError !== p.fieldError) {
      render(n);
    }
  });
}
