#!/usr/bin/env node
// @manipulation build-neighborhoods
//   in:     data/raw/neighborhoods.geojson (the pinned City of Duluth response; its sha256 is checked against data/raw/neighborhoods-inputs.json first)
//           and public/terrain/duluth.json (the inner elevation grid: zoom, originPx, width, height)
//   out:    public/terrain/duluth-neighborhoods.json (31 neighborhoods in inner-grid pixel space, 1/8 pixel integers, with a label anchor and long axis for each)
//   effect: reduces (about 32,000 outline points become a few thousand: Douglas-Peucker at 12 m, then rounding to 1/8 pixel; rings under 3 points are dropped, holes are kept;
//           the area is measured on the sphere from the raw outline, before any simplification)
// @pocTriage: not a throwaway. This is the committed, deterministic neighborhood bake, wired as `npm run build:neighborhoods` in package.json; nothing further to promote.
//
//   node scripts/build-neighborhoods.mjs
//
// PIXEL SPACE. x east and y south, in pixels of the inner elevation grid measured from the crop's north-west corner, so a point on
// this file's map lies on the same ground as the terrain. The projection is `lonLatToGlobalPx` of src/geo.ts. Stored coordinates are
// integers of 1/8 pixel (about 6.5 m). A ring is flat [x0, y0, x1, y1, ...] and closed implicitly; the outer ring comes first, then holes.
//
// LABEL PLACEMENT. `anchor` is the pole of inaccessibility of the largest polygon (the interior point farthest from the outline), found by
// the grid-refinement search in scripts/lib/vector.mjs on the stored (rounded) outline, so it is inside the stored polygon. `angleDeg` is the
// long axis from a principal-axis fit of that polygon's outline, in (-90, 90] clockwise from east: text along it reads left to right on a
// north-up map. `lengthKm` and `widthKm` are the chords through the anchor along and across that axis, which is how much room a label has.
//
// DETERMINISM. No clock, no Math.random, no network. The same inputs give the same bytes. The output is refused when it passes MAX_BYTES.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseNeighborhoodsGeoJson } from './lib/geojson.mjs';
import {
  dequantise,
  extentThrough,
  gridProjector,
  metresPerPixel,
  normaliseAxisDeg,
  pointInRings,
  polylabel,
  principalAxisDeg,
  quantise,
  ringArea,
  simplifyRing,
  sphericalRingAreaKm2,
} from './lib/vector.mjs';

const MAX_BYTES = 160_000;
const SIMPLIFY_M = 12;
const POLYLABEL_PRECISION_PX = 0.02;

/** Display names that differ from the City's `NAME`; every other name is shown as it is. */
const LABELS = new Map([
  ['CBD', 'Downtown'],
  ['Morley Hts/Parkview', 'Morley Heights / Parkview'],
  ['Fond Du Lac', 'Fond du Lac'],
]);

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const manifest = JSON.parse(readFileSync(here('data/raw/neighborhoods-inputs.json'), 'utf8'));
const rawBytes = readFileSync(here('data/raw/neighborhoods.geojson'));
if (sha256(rawBytes) !== manifest.sha256 || rawBytes.length !== manifest.bytes) {
  console.error(`STOP: data/raw/neighborhoods.geojson does not match its manifest (sha256 ${sha256(rawBytes)}, manifest ${manifest.sha256}). Re-run capture:neighborhoods, or restore the file.`);
  process.exit(1);
}
const collection = parseNeighborhoodsGeoJson(rawBytes.toString('utf8'));

const gridJson = JSON.parse(readFileSync(here('public/terrain/duluth.json'), 'utf8'));
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);
const kmPerPx = mPerPx / 1000;
const tolPx = SIMPLIFY_M / mPerPx;

/** A GeoJSON ring to a stored ring: projected, simplified, rounded to 1/8 pixel, consecutive repeats removed. Null under three points. */
function storeRing(lonLatRing) {
  const px = lonLatRing.map(([lon, lat]) => project(lon, lat));
  const q = simplifyRing(px, tolPx).map(([x, y]) => [quantise(x), quantise(y)]);
  const out = [];
  for (const p of q) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out.length >= 3 ? out : null;
}

const toPx = (ring) => ring.map(([x, y]) => [dequantise(x), dequantise(y)]);
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;

const neighborhoods = [];
const features = [...collection.features].sort((a, b) => a.properties.ID - b.properties.ID);
for (const f of features) {
  const geoPolys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const polygons = [];
  let areaKm2 = 0;
  for (const poly of geoPolys) {
    const [outerGeo, ...holesGeo] = poly;
    areaKm2 += sphericalRingAreaKm2(outerGeo);
    for (const h of holesGeo) areaKm2 -= sphericalRingAreaKm2(h);
    const outer = storeRing(outerGeo);
    if (!outer) continue; // holes without an outer ring mean nothing
    const holes = holesGeo.map(storeRing).filter((r) => r !== null);
    polygons.push([outer, ...holes]);
  }
  if (polygons.length === 0) throw new Error(`neighborhood ${f.properties.NAME}: no polygon is left after simplification`);

  // The largest polygon (outer area minus holes, in stored pixels) carries the label.
  const areaPx = (rings) => Math.abs(ringArea(toPx(rings[0]))) - rings.slice(1).reduce((s, r) => s + Math.abs(ringArea(toPx(r))), 0);
  const largest = polygons.reduce((best, p) => (areaPx(p) > areaPx(best) ? p : best));
  const ringsPx = largest.map(toPx);
  const pole = polylabel(ringsPx, POLYLABEL_PRECISION_PX);
  const anchor = [quantise(pole.x), quantise(pole.y)];
  const anchorPx = [dequantise(anchor[0]), dequantise(anchor[1])];
  if (!pointInRings(anchorPx[0], anchorPx[1], ringsPx)) throw new Error(`neighborhood ${f.properties.NAME}: the label anchor fell outside its polygon`);
  // Rounded last (normalising after rounding leaves float noise such as 23.900000000000006); -90 means 90, the range is (-90, 90].
  let angleDeg = round(normaliseAxisDeg(principalAxisDeg(ringsPx[0])), 1);
  if (angleDeg <= -90) angleDeg = 90;
  const room = extentThrough(ringsPx, anchorPx, angleDeg);
  const lengthKm = round(room.along * kmPerPx, 3);
  const widthKm = round(room.across * kmPerPx, 3);
  if (!(lengthKm > 0 && widthKm > 0)) throw new Error(`neighborhood ${f.properties.NAME}: the label room along or across the long axis is empty`);

  neighborhoods.push({
    id: f.properties.ID,
    name: f.properties.NAME,
    label: LABELS.get(f.properties.NAME) ?? f.properties.NAME,
    polygons: polygons.map((rings) => rings.map((ring) => ring.flat())),
    areaKm2: round(areaKm2, 3),
    anchor: { x: anchor[0], y: anchor[1] },
    angleDeg,
    lengthKm,
    widthKm,
  });
}

const code = {};
for (const p of ['scripts/build-neighborhoods.mjs', 'scripts/lib/vector.mjs', 'scripts/lib/geojson.mjs', 'src/geo.ts']) code[p] = sha256(readFileSync(here(p)));

const ringCount = neighborhoods.reduce((s, n) => s + n.polygons.reduce((t, p) => t + p.length, 0), 0);
const pointCount = neighborhoods.reduce((s, n) => s + n.polygons.reduce((t, p) => t + p.reduce((u, r) => u + r.length / 2, 0), 0), 0);
const header = {
  format: 'duluth-neighborhoods',
  version: 1,
  grid,
  quantum: 8,
  source: { url: manifest.url, capturedOn: manifest.capturedOn, rawSha256: manifest.sha256, credit: manifest.credit, licence: manifest.licence },
  code,
  counts: { neighborhoods: neighborhoods.length, polygons: neighborhoods.reduce((s, n) => s + n.polygons.length, 0), rings: ringCount, points: pointCount },
};
// One neighborhood per line keeps the committed file readable in a diff.
const text = `${JSON.stringify(header).slice(0, -1)},"neighborhoods":[\n${neighborhoods.map((n) => JSON.stringify(n)).join(',\n')}\n]}\n`;
const bytes = Buffer.from(text);
if (bytes.length > MAX_BYTES) {
  console.error(`STOP: the file would be ${bytes.length} bytes, over the ${MAX_BYTES} byte budget. Raise SIMPLIFY_M only after reporting it.`);
  process.exit(1);
}
writeFileSync(here('public/terrain/duluth-neighborhoods.json'), bytes);
console.log(`wrote public/terrain/duluth-neighborhoods.json: ${bytes.length} bytes, sha256 ${sha256(bytes)}`);
console.log(`${neighborhoods.length} neighborhoods, ${header.counts.polygons} polygons, ${ringCount} rings, ${pointCount} points (from ${collection.features.length} features)`);
