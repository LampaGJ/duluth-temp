import { byId, clear, el } from './dom';
import { formatClock } from './format';
import { icon } from './icons';
import { mapNotes } from './mapNotes';
import { outerFieldLine } from './outerFieldStatus';
import type { AppState, AppStore } from './state';
import { positionCountsSentence, sourceCountsLine, sourcesSummary, windCountsSentence } from './summary';

/** The sources panel: one row per source, the model provider, and the attributions. */
/** Working and failed differ in shape (circle with a tick, triangle with a mark), not only in colour. */
const statusMark = (ok: boolean) => el('span', { class: `status ${ok ? 'ok' : 'error'}`, role: 'img', 'aria-label': ok ? 'working' : 'failed' }, icon(ok ? 'check_circle' : 'warning'));

/** A feed that has not answered yet (first load only): a turning mark, so it is not mistaken for working or failed. */
const readingMark = () => el('span', { class: 'status', role: 'img', 'aria-label': 'still reading' }, icon('progress_activity', 'spin'));

/** The credit for the aerial photo draped on the land; shown in the Sources list. */
export const IMAGERY_CREDIT = 'Aerial imagery: USGS National Agriculture Imagery Program (NAIP), public domain.';

/** The note that goes with the simulated tree cover, shown in the Sources fine print. */
export const TREE_COVER_NOTE =
  'Tree cover is simulated from USGS 3DEP lidar canopy cover and height; each drawn tree stands for a patch of forest, and farther away the ground is drawn as forest from the same lidar.';

/** The note about "My location" in the fine print: where the device's position goes (nowhere). */
export const LOCATION_NOTE = "My location uses your device's position only inside this page; it is not sent or stored.";

/** The credit for the neighborhood outlines; shown in the Sources list. */
export const NEIGHBORHOOD_CREDIT = 'Neighborhood boundaries: City of Duluth Planning Division.';

/** The credit for the unofficial areas and the towns; shown in the Sources list. */
export const AREAS_CREDIT =
  'Airport outline: OpenStreetMap contributors (ODbL). Town and township boundaries: US Census Bureau TIGERweb (public domain). Superior neighborhood boundaries: City of Superior and Douglas County, Wisconsin GIS. District outlines (Canal Park, Miller Hill, the Craft District and the other unofficial districts) drawn for this map between street intersections taken from OpenStreetMap contributors (ODbL).';

/** The credit for the highways, railroads, bridges and airport runways; shown in the Sources list. */
export const LINES_CREDIT = 'Highways and railroads: US Census Bureau TIGER/Line. Bridges, airport runways, taxiways and aprons: OpenStreetMap contributors (ODbL).';

/** The credit for the alleys and paths, the trails and the streams; shown in the Sources list. */
export const EXTRA_LINES_CREDIT =
  'Streets, alleys, footpaths, tracks, cycleways and streams outside the city: © OpenStreetMap contributors (ODbL). Official trails and streams inside the city: City of Duluth.';

/** The credit for the buildings; shown in the Sources list. */
export const BUILDINGS_CREDIT =
  'Building footprints and heights: Overture Maps Foundation, with OpenStreetMap contributors and Microsoft (ODbL). Heights are modelled, not surveyed. Duluth International Airport buildings modelled on OpenStreetMap footprints.';

/** The credit for the page's typeface, bundled with the page. */
export const FONT_CREDIT = 'Typeface: Inter by Rasmus Andersson (SIL Open Font License 1.1).';

export function bindSources(store: AppStore, terrainAttribution: string | null): void {
  const summary = byId('sources-summary');
  const body = byId('sources-body');

  const render = (s: AppState) => {
    const sources = s.snapshot?.sources ?? [];
    summary.textContent = sourcesSummary(sources);
    clear(body);

    for (const src of sources) {
      const positionCount = positionCountsSentence(src.positionCounts);
      body.appendChild(
        el(
          'div',
          { class: 'source-row' },
          src.status === 'pending' ? readingMark() : statusMark(src.status === 'ok'),
          el('a', { href: src.homepage, target: '_blank', rel: 'noopener noreferrer' }, src.label),
          el('span', { class: 'detail-line' }, sourceCountsLine(src)),
          src.windCounts ? el('span', { class: 'detail-line' }, windCountsSentence(src.windCounts)) : null,
          positionCount ? el('span', { class: 'detail-line' }, positionCount) : null,
          src.error ? el('span', { class: 'error-line' }, src.error) : null,
        ),
      );
    }

    if (s.fieldStatus === 'ready' && s.field) {
      body.appendChild(
        el(
          'div',
          { class: 'source-row' },
          statusMark(true),
          el('a', { href: s.field.homepage, target: '_blank', rel: 'noopener noreferrer' }, `${s.field.provider} (model estimate)`),
          el('span', { class: 'detail-line' }, `Grid of ${s.field.cols} × ${s.field.rows} estimates, valid ${formatClock(s.field.validAt, true)}`),
        ),
      );
    } else if (s.fieldStatus === 'error') {
      body.appendChild(
        el(
          'div',
          { class: 'source-row' },
          statusMark(false),
          el('span', null, 'Model estimate provider'),
          el('span', { class: 'error-line' }, s.fieldError ?? 'The model estimate could not be loaded.'),
        ),
      );
    }

    const outerLine = outerFieldLine({ ...s, hoodsOn: s.layers.hoods });
    if (outerLine) {
      const ok = s.outerFieldStatus === 'ready';
      body.appendChild(el('div', { class: 'source-row' }, statusMark(ok), el('span', { class: ok ? 'detail-line' : 'error-line' }, outerLine)));
    }

    // Map parts that failed to load, each in plain words: the outer Ambient box, the land outside the inner map, the airports.
    const failedParts = s.outerAmbientNote ? [s.outerAmbientNote, ...mapNotes(s)] : mapNotes(s);
    for (const note of failedParts) {
      body.appendChild(el('div', { class: 'source-row' }, statusMark(false), el('span', { class: 'error-line' }, note)));
    }

    body.appendChild(
      el(
        'div',
        { class: 'fineprint' },
        terrainAttribution ? el('p', null, terrainAttribution) : el('p', null, 'Terrain data did not load.'),
        el('p', null, IMAGERY_CREDIT),
        el('p', null, TREE_COVER_NOTE),
        el('p', null, NEIGHBORHOOD_CREDIT),
        el('p', null, AREAS_CREDIT),
        el('p', null, LINES_CREDIT),
        el('p', null, EXTRA_LINES_CREDIT),
        el('p', null, BUILDINGS_CREDIT),
        el('p', null, 'Model estimate: Open-Meteo (CC BY 4.0)'),
        el('p', null, 'Citizen station readings are unverified.'),
        el('p', null, LOCATION_NOTE),
        el('p', null, FONT_CREDIT),
      ),
    );
  };

  render(store.get());
  store.subscribe((n, p) => {
    const outerChanged =
      n.outerFieldStatus !== p.outerFieldStatus ||
      n.outerFieldStations !== p.outerFieldStations ||
      n.outerFieldError !== p.outerFieldError ||
      n.layers.hoods !== p.layers.hoods ||
      n.outerAmbientNote !== p.outerAmbientNote ||
      n.outerTerrainNote !== p.outerTerrainNote ||
      n.airportNote !== p.airportNote ||
      n.extraLineNotes !== p.extraLineNotes;
    if (n.snapshot !== p.snapshot || n.fieldStatus !== p.fieldStatus || n.field !== p.field || n.fieldError !== p.fieldError || outerChanged) {
      render(n);
    }
  });
}
