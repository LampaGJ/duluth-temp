import { AREA_KIND_TITLES, hoodTableRows, hoodWindNote } from '../scene/hoods';
import { AREA_KINDS } from '../scene/neighborhoodData';
import { byId, clear, el } from './dom';
import { formatHoodWind } from './format';
import { hoodAveragesFor, hoodWindFor, type AppState, type AppStore } from './state';

/**
 * A plain table of the area averages, for anyone who cannot use the map: name, readings, average, wind. The areas come in groups
 * (official neighborhoods, unofficial areas, towns and townships), each with its own heading row, so a reader can tell them apart.
 */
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
    // The same per-area wind the flags use; looked up by id because the table rows are grouped and sorted by name.
    const wind = hoodWindFor(s);
    const groups = AREA_KINDS.map((kind) => ({ kind, rows: rows.filter((r) => r.kind === kind) })).filter((g) => g.rows.length > 0);
    const tables = groups.flatMap((g) => [
      el('tbody', null, el('tr', { class: 'kind-row' }, el('th', { scope: 'colgroup', colspan: '4' }, `${AREA_KIND_TITLES[g.kind]} (${g.rows.length})`))),
      el(
        'tbody',
        null,
        ...g.rows.map((r) => {
          // A wind that is not from a station inside the area says so: the word "estimate" under it, with the reason in the tooltip.
          const w = wind.get(r.id);
          const note = hoodWindNote(w);
          // An average that is not from a station inside the area says so too: "~" before it, the word "estimate" under it, the reason in the tooltip.
          const average = el('td', r.note ? { title: r.note.title } : null, r.average, r.note ? el('span', { class: 'wind-est' }, r.note.label) : null);
          return el(
            'tr',
            null,
            el('th', { scope: 'row' }, r.name),
            el('td', null, String(r.count)),
            average,
            el('td', note ? { title: note.title } : null, formatHoodWind(w, s.unit), note ? el('span', { class: 'wind-est' }, note.label) : null),
          );
        }),
      ),
    ]);
    wrap.appendChild(
      el(
        'table',
        { class: 'readings-table' },
        el(
          'caption',
          { class: 'muted' },
          `${rows.length} areas, grouped by kind and then by name. The average uses fresh air readings only, and leaves out stations with no set position. A reading counts for the most specific area that holds it. Where no station stands inside an area, its average is marked estimate (written with a ~): the weighted average of the 4 nearest stations, counting height difference double. The wind is the one the flags show; where no station stands inside an area it is marked estimate and comes from stations nearby or the weather model.`,
        ),
        el('thead', null, el('tr', null, ...['Area', 'Readings', 'Average', 'Wind'].map((t) => el('th', { scope: 'col' }, t)))),
        ...tables,
      ),
    );
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (n.snapshot !== p.snapshot || n.unit !== p.unit || n.hoodsData !== p.hoodsData || n.hoodsStatus !== p.hoodsStatus || n.field !== p.field) render(n);
  });
}
