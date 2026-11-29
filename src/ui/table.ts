import { STALE_AFTER_MIN } from '../contract';
import { byId, clear, el } from './dom';
import { formatClock, formatCoords, formatTemp, formatWindCompact } from './format';
import type { AppState, AppStore } from './state';
import { POSITION_SHORT_NOTE } from './summary';

const OPERATOR = { government: 'Government', research: 'Research', citizen: 'Citizen' } as const;

/** A real table of every station, coldest first. Also the fallback when WebGL is unavailable. */
export function bindTable(store: AppStore, selectStation: (key: string) => void): void {
  const wrap = byId('table-wrap');

  const render = (s: AppState) => {
    clear(wrap);
    const stations = s.snapshot?.stations ?? [];
    if (stations.length === 0) {
      wrap.appendChild(el('p', { class: 'muted' }, s.loading ? 'Reading stations…' : 'No station readings to show.'));
      return;
    }
    const rows = [...stations].sort((a, b) => a.headline.tempC - b.headline.tempC || a.name.localeCompare(b.name, 'en'));
    const selectedKey = s.selection?.kind === 'station' ? s.selection.key : null;
    const sourceLabel = (id: string) => s.snapshot?.sources.find((x) => x.source === id)?.label ?? id;

    const body = el('tbody');
    for (const st of rows) {
      const h = st.headline;
      const flags = [st.stale ? `older than ${STALE_AFTER_MIN} min` : null, st.suspect ? 'disagrees with neighbours' : null].filter(Boolean);
      const nameBtn = el('button', { type: 'button', class: 'link-btn' }, st.name);
      const tr = el(
        'tr',
        { class: st.key === selectedKey ? 'is-selected' : null },
        el('td', null, nameBtn, st.positionNotSet ? el('span', { class: 'pos-note' }, POSITION_SHORT_NOTE) : null),
        el('td', null, formatTemp(h.tempC, s.unit, 1), flags.length ? ` (${flags.join('; ')})` : ''),
        el('td', null, formatWindCompact(st.wind, s.unit)),
        el('td', null, h.kind === 'water' ? 'Water' : 'Air'),
        el('td', null, formatClock(h.observedAt, true)),
        el('td', null, st.lat.toFixed(5)),
        el('td', null, st.lon.toFixed(5).replace('-', '−')),
        el('td', null, OPERATOR[st.operator]),
        el('td', null, sourceLabel(h.source)),
      );
      tr.title = formatCoords(st.lat, st.lon);
      tr.addEventListener('click', () => selectStation(st.key));
      body.appendChild(tr);
    }
    wrap.appendChild(
      el(
        'table',
        { class: 'readings-table' },
        el('caption', { class: 'muted' }, `${rows.length} stations, coldest first. Click a row to select it.`),
        el(
          'thead',
          null,
          el('tr', null, ...['Name', 'Temperature', 'Wind', 'Kind', 'Measured', 'Latitude', 'Longitude', 'Operator', 'Source'].map((t) => el('th', { scope: 'col' }, t))),
        ),
        body,
      ),
    );
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (n.snapshot !== p.snapshot || n.unit !== p.unit || n.selection !== p.selection || n.loading !== p.loading) render(n);
  });
}
