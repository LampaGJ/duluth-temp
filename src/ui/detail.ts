import { STALE_AFTER_MIN, SUSPECT_AGREE_C, SUSPECT_DELTA_C, SUSPECT_SOFT_DELTA_C, SUSPECT_SUPPORT, type PointEstimate, type Station } from '../contract';
import type { TerrainFrame } from '../geo';
import { append, byId, clear, copyText, el, type Child } from './dom';
import {
  formatAge,
  formatBothUnits,
  formatClock,
  formatCoords,
  formatCoordsPlain,
  formatDistance,
  formatTemp,
  formatWindLine,
  metresToFeet,
  windAgeDiffers,
} from './format';
import { icon, type IconName } from './icons';
import { nearestStations } from './nearest';
import type { AppState, AppStore } from './state';
import { positionNote } from './summary';

export interface DetailDeps {
  store: AppStore;
  /** Null when the terrain failed to load; terrain elevation is then left out. */
  frame: TerrainFrame | null;
  loadPointEstimate(lat: number, lon: number): Promise<PointEstimate>;
  selectStation(key: string): void;
  clearSelection(): void;
}

type PointState =
  | { key: string; status: 'loading' }
  | { key: string; status: 'ready'; estimate: PointEstimate }
  | { key: string; status: 'error'; message: string };

const OPERATOR_LABEL = { government: 'Government agency', research: 'Research institution', citizen: 'Citizen station (unverified)' } as const;

const KIND_ICON = { air: 'air', water: 'water_drop', pavement: 'road' } as const satisfies Record<string, IconName>;

/** A definition-list label with its icon. */
const term = (iconName: IconName, text: string) => el('dt', null, icon(iconName), text);

const metresAndFeet = (m: number) => `${Math.round(m)} m (${Math.round(metresToFeet(m))} ft)`;

/** The detail card for the selected station or clicked point. */
export function bindDetail(deps: DetailDeps): void {
  const { store } = deps;
  const root = byId('detail');
  let point: PointState | null = null;

  const sourceLabel = (s: AppState, id: string) => s.snapshot?.sources.find((x) => x.source === id)?.label ?? id;

  const closeButton = () => {
    const b = el('button', { type: 'button', class: 'close', 'aria-label': 'Close details' }, icon('close'));
    b.addEventListener('click', deps.clearSelection);
    return b;
  };

  const coordsRow = (lat: number, lon: number): Child[] => {
    const copyLabel = el('span', null, 'Copy');
    const copy = el('button', { type: 'button', class: 'copy' }, icon('content_copy'), copyLabel);
    copy.addEventListener('click', async () => {
      const ok = await copyText(formatCoordsPlain(lat, lon));
      copyLabel.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => {
        copyLabel.textContent = 'Copy';
      }, 1500);
    });
    return [el('span', null, formatCoords(lat, lon), ' '), copy];
  };

  const osmLink = (lat: number, lon: number) =>
    el(
      'a',
      { href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=15/${lat}/${lon}`, target: '_blank', rel: 'noopener noreferrer' },
      icon('map'),
      'Open location in OpenStreetMap',
    );

  const terrainRow = (lat: number, lon: number): Child[] => {
    const m = deps.frame?.elevationAt(lon, lat) ?? null;
    return [term('landscape', 'Terrain elevation'), el('dd', null, m === null ? 'not available' : metresAndFeet(m))];
  };

  const stationCard = (s: AppState, station: Station) => {
    const h = station.headline;
    const kv = el('dl', { class: 'kv' });
    const add = (i: IconName, k: string, ...v: Child[]) => kv.append(term(i, k), el('dd', null, ...v));
    add(KIND_ICON[h.kind], 'Kind', h.kind === 'water' ? 'Water' : h.kind === 'air' ? 'Air' : 'Pavement');
    add('schedule', 'Measured', formatClock(h.observedAt, true), ' (', el('span', { 'data-age': h.observedAt }, formatAge(h.observedAt, s.now)), ')');
    add('my_location', 'GPS', ...coordsRow(station.lat, station.lon));
    add('altitude', 'Station elevation', station.stationElevM === null ? 'not reported by the source' : `${metresAndFeet(station.stationElevM)}, as the source reports it`);
    append(kv, terrainRow(station.lat, station.lon));
    add('badge', 'Operator', OPERATOR_LABEL[station.operator], ' · network ', h.network);

    const readings = el(
      'table',
      { class: 'mini-table' },
      el('thead', null, el('tr', null, ...['Kind', 'Temperature', 'Measured', 'Source'].map((t) => el('th', { scope: 'col' }, t)))),
      el(
        'tbody',
        null,
        ...station.readings.map((r) =>
          el(
            'tr',
            null,
            el('td', null, icon(KIND_ICON[r.kind]), r.kind),
            el('td', null, formatTemp(r.tempC, s.unit, 1)),
            el('td', null, formatClock(r.observedAt, false)),
            el('td', null, sourceLabel(s, r.source)),
          ),
        ),
      ),
    );

    // One line of wind in words; its own age only when it was measured well apart from the temperature. No wind, no line.
    const w = station.wind;
    const windLine = w
      ? el(
          'p',
          { class: 'wind-line' },
          formatWindLine(w, s.unit),
          ...(windAgeDiffers(w.observedAt, h.observedAt) ? [', measured ', el('span', { 'data-age': w.observedAt }, formatAge(w.observedAt, s.now))] : []),
        )
      : null;

    return [
      el('div', { class: 'detail-head' }, el('h2', { class: 'name' }, station.name), closeButton()),
      el('div', { class: 'big-temp' }, formatBothUnits(h.tempC)),
      windLine,
      kv,
      station.positionNotSet ? el('p', { class: 'note' }, positionNote(station)) : null,
      station.stale
        ? el('p', { class: 'note' }, `Stale: this reading is older than ${STALE_AFTER_MIN} minutes, so its label is dimmed on the map.`)
        : null,
      station.suspect
        ? el(
            'p',
            { class: 'note' },
            `Suspect: this reading is more than ${SUSPECT_DELTA_C} °C from the middle value of its nearest neighbours, or more than ${SUSPECT_SOFT_DELTA_C} °C from it with fewer than ${SUSPECT_SUPPORT} of them within ${SUSPECT_AGREE_C} °C. It is marked with ? and left out of the colour scale and the low and high figures.`,
          )
        : null,
      el('p', null, el('a', { href: h.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, icon('open_in_new'), `Check this reading at ${sourceLabel(s, h.source)}`)),
      el('h2', null, station.readings.length === 1 ? 'Reading' : `All ${station.readings.length} readings`),
      readings,
      el('p', null, osmLink(station.lat, station.lon)),
    ];
  };

  const pointCard = (s: AppState, lat: number, lon: number) => {
    const kv = el('dl', { class: 'kv' });
    kv.append(term('my_location', 'GPS'), el('dd', null, ...coordsRow(lat, lon)));
    append(kv, terrainRow(lat, lon));

    let estimate: HTMLElement;
    if (!point || point.status === 'loading') {
      estimate = el('p', { class: 'muted' }, 'Model estimate: loading…');
    } else if (point.status === 'error') {
      estimate = el('p', { class: 'notice' }, `Model estimate unavailable: ${point.message}`);
    } else {
      const e = point.estimate;
      estimate = el('p', { class: 'estimate' }, `Model estimate: ${formatBothUnits(e.tempC)}`, el('br'), el('span', { class: 'muted', style: 'font-size:12.5px;font-weight:400' }, `(${e.provider}, valid ${formatClock(e.validAt, true)})`));
    }

    const near = nearestStations({ lat, lon }, s.snapshot?.stations ?? [], 3);
    const list = near.length
      ? el(
          'ol',
          { class: 'nearest' },
          ...near.map((n) => {
            const b = el('button', { type: 'button', class: 'link-btn' }, n.station.name);
            b.addEventListener('click', () => deps.selectStation(n.station.key));
            return el('li', null, b, `: ${formatTemp(n.station.headline.tempC, s.unit, 1)} · ${formatDistance(n.km)} ${n.compass}`);
          }),
        )
      : el('p', { class: 'muted' }, 'No station has a fresh air reading right now.');

    return [
      el('div', { class: 'detail-head' }, el('h2', { class: 'name' }, icon('pin_drop'), 'Point estimate'), closeButton()),
      kv,
      estimate,
      el('p', null, icon('near_me'), 'No sensor is at this exact spot. The nearest measurements are:'),
      list,
      el('p', null, osmLink(lat, lon)),
    ];
  };

  const render = (s: AppState) => {
    const sel = s.selection;
    root.hidden = sel === null;
    clear(root);
    if (!sel) return;
    if (sel.kind === 'station') {
      const station = s.snapshot?.stations.find((x) => x.key === sel.key);
      if (!station) {
        root.append(
          el('div', { class: 'detail-head' }, el('h2', { class: 'name' }, 'Station not in the latest update'), closeButton()),
          el('p', { class: 'muted' }, 'This station has no current reading. It may have expired or its source may be unreachable.'),
        );
        return;
      }
      append(root, stationCard(s, station));
    } else {
      append(root, pointCard(s, sel.lat, sel.lon));
    }
  };

  const startPoint = (lat: number, lon: number) => {
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    point = { key, status: 'loading' };
    deps
      .loadPointEstimate(lat, lon)
      .then((estimate) => ({ key, status: 'ready', estimate }) as PointState)
      .catch((err: unknown) => ({ key, status: 'error', message: err instanceof Error ? err.message : String(err) }) as PointState)
      .then((result) => {
        const sel = store.get().selection;
        if (sel?.kind !== 'point' || `${sel.lat.toFixed(5)},${sel.lon.toFixed(5)}` !== key) return; // moved on
        point = result;
        render(store.get());
      });
  };

  render(store.get());
  store.subscribe((n, p) => {
    if (n.selection !== p.selection) {
      if (n.selection?.kind === 'point') startPoint(n.selection.lat, n.selection.lon);
      else point = null;
      render(n);
    } else if (n.snapshot !== p.snapshot || n.unit !== p.unit) {
      render(n);
    } else if (n.now !== p.now) {
      // Only the "9 min ago" text moves; update it in place so focus is not lost.
      for (const span of root.querySelectorAll<HTMLElement>('[data-age]')) {
        span.textContent = formatAge(span.dataset.age ?? '', n.now);
      }
    }
  });
}
