import { hoodTableRows } from '../scene/hoods';
import { byId, clear, el } from './dom';
import { formatHoodWind } from './format';
import { hoodAveragesFor, hoodWindFor, type AppState, type AppStore } from './state';

/** A plain table of the neighborhood averages, for anyone who cannot use the map: name, readings, average, wind. */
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
    // The same per-neighborhood wind the flags use; looked up by name because the table rows are sorted by name.
    const wind = hoodWindFor(s);
    const windOf = new Map(d.neighborhoods.map((n) => [n.label, formatHoodWind(wind.get(n.id), s.unit)]));
    const body = el('tbody');
    for (const r of rows) {
      body.appendChild(
        el('tr', null, el('th', { scope: 'row' }, r.name), el('td', null, String(r.count)), el('td', null, r.average), el('td', null, windOf.get(r.name) ?? 'no wind data')),
      );
    }
    wrap.appendChild(
      el(
        'table',
        { class: 'readings-table' },
        el('caption', { class: 'muted' }, `${rows.length} Duluth neighborhoods by name. The average uses fresh air readings only, and leaves out stations with no set position. The wind is the one the flags show.`),
        el('thead', null, el('tr', null, ...['Neighborhood', 'Readings', 'Average', 'Wind'].map((t) => el('th', { scope: 'col' }, t)))),
        body,
      ),
    );
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (n.snapshot !== p.snapshot || n.unit !== p.unit || n.hoodsData !== p.hoodsData || n.hoodsStatus !== p.hoodsStatus || n.field !== p.field) render(n);
  });
}
