// The capture side of the City of Duluth neighborhoods (issue #58, item migrate-light-sources): the pure step that turns the answer of the updater's plan into
// the pinned file `scripts/capture-neighborhoods.mjs` used to write. The registry source `neighborhoods-city` names `finishNeighborhoods` as its
// `assembly.finish`; the strict parse is the capture's own (scripts/lib/geojson.mjs) and the pinned file is the response bytes, unchanged.
// Nothing here reads the clock or the network.
import { parseNeighborhoodsGeoJson } from './geojson.mjs';

/** The request: the City of Duluth ArcGIS Online layer Neighborhoods_Duluth, ONLY `NAME` and `ID` (the layer's edit-tracking attributes hold account names and an email address), WGS84 GeoJSON. */
export const NEIGHBORHOODS_URL = 'https://services.arcgis.com/DgKyOSWnVuXUe0Jp/arcgis/rest/services/Neighborhoods_Duluth/FeatureServer/0/query?where=1%3D1&outFields=NAME,ID&outSR=4326&f=geojson';

/**
 * The pinned neighborhoods, from the answer of the updater's plan: the response as received, parsed with the strict schema first (only `NAME` and `ID`, at
 * least one polygon, no repeated name or ID). `records` is the number of neighborhoods.
 */
export function finishNeighborhoods(answers) {
  const parsed = parseNeighborhoodsGeoJson(answers[0] ?? '');
  return { text: answers[0] ?? '', records: parsed.features.length };
}
