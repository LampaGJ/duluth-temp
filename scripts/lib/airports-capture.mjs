// The capture side of the OpenStreetMap airports (issue #58, item migrate-heavy-sources): the pure step that turns the Overpass answer of the updater's plan
// into the pinned file `scripts/capture-airports.mjs` used to write. The registry source `airports-osm` names `finishAirports` as its `assembly.finish`;
// the pin is the capture's own (`pinAirportAnswer`, `serialisePinned` of scripts/lib/airports.mjs). Nothing here reads the clock or the network.
import { pinAirportAnswer, serialisePinned } from './airports.mjs';

/** The map box the airport features are asked for (the same one every box-shaped capture uses). */
export const AIRPORTS_BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });
/** Duluth International and its neighbours on the plateau: the buildings the bake may model or exclude. */
export const KDLH_BOX = Object.freeze({ west: -92.225, east: -92.165, south: 46.828, north: 46.858 });
const bbox = (b) => `${b.south},${b.west},${b.north},${b.east}`;
/** The Overpass query of the airports: aeroway ways in the map box and the building ways of `KDLH_BOX`, `out tags geom;` and never `out meta`. */
export const AIRPORTS_QUERY = `[out:json][timeout:120];
(
  way["aeroway"~"^(runway|taxiway|apron|terminal|hangar)$"](${bbox(AIRPORTS_BOX)});
  way["building"](${bbox(KDLH_BOX)});
);
out tags geom;
`;

/**
 * The pinned airports, from the answer of the updater's plan: only the tags in `AIRPORT_TAG_KEYS` and the node positions, ways sorted by id, a header line
 * and one way per line. The answer's header (its database time) is never copied, so the same map data always gives the same bytes. A partial answer (a
 * `remark`) and an answer with no way are refused. `records` is the number of ways kept.
 */
export function finishAirports(answers) {
  const pinned = pinAirportAnswer(answers[0] ?? '');
  return { text: serialisePinned(pinned), records: pinned.elements.length };
}
