import { hoodTableRows } from '../scene/hoods';
import { byId, clear, el } from './dom';
import { hoodAveragesFor, type AppState, type AppStore } from './state';

/** A plain table of the neighborhood averages, for anyone who cannot use the map: name, readings, average. */
export function bindHoodsTable(store: AppStore): void {
  const wrap = byId('hoods-wrap');

  const render = (s: AppState) => {
    clear(wrap);
    const d = s.hoodsData;
    if (!d) {
      wrap.appendChild(el('p', { class: 'muted' }, s.hoodsStatus === 'failed' ? 'The neighborhood outlines did not load.' : 'Loading the neighborhoods…'));
      return;
    }
    const rows = hoodTableRows(d.neighborhoods, hoodAveragesFor(s), s.unit);
    const body = el('tbody');
    for (const r of rows) {
      body.appendChild(el('tr', null, el('th', { scope: 'row' }, r.name), el('td', null, String(r.count)), el('td', null, r.average)));
    }
    wrap.appendChild(
      el(
        'table',
        { class: 'readings-table' },
        el('caption', { class: 'muted' }, `${rows.length} Duluth neighborhoods by name. The average uses fresh air readings only.`),
        el('thead', null, el('tr', null, ...['Neighborhood', 'Readings', 'Average'].map((t) => el('th', { scope: 'col' }, t)))),
        body,
      ),
    );
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (n.snapshot !== p.snapshot || n.unit !== p.unit || n.hoodsData !== p.hoodsData || n.hoodsStatus !== p.hoodsStatus) render(n);
  });
}
