#!/usr/bin/env node
// @manipulation build-terrain
//   in:     the pinned Terrarium elevation tiles (Mapzen/Tilezen terrain tiles hosted on AWS Open Data, public PNGs at s3.amazonaws.com/elevation-tiles-prod): the
//           tile files under data/cache/terrain-tiles (git-ignored; fetched by `node scripts/update.mjs --only elevation-terrarium`) and the committed manifest
//           data/raw/terrain-tiles-inputs.json, which lists every tile's z/x/y, bytes and sha256 and is checked tile by tile before a pixel is read. The tiles that
//           cover the map box (BOUNDS) at zoom 11, and those that cover the square round the disc at zoom 9. Each tile's sha256 is recorded in the sidecar.
//   out:    public/terrain/duluth.png + public/terrain/duluth.json (the inner crop) and public/terrain/duluth-outer.png + public/terrain/duluth-outer.json (the outer
//           crop, with its `despike` record); each sidecar is parsed with the page's own schema (TerrainJsonSchema, OuterTerrainJsonSchema in src/scene/terrain.ts)
//           before any file is written
//   effect: reduces (each crop is a lossless pixel-for-pixel copy of the part of the tiles it covers, so the pixels outside the crop are dropped; on the outer crop only, a
//           pixel more than DESPIKE_THRESHOLD_M from the median of its 3x3 neighbourhood is replaced by that median, and the count is recorded as `despike.replaced`)
// @pocTriage: not a throwaway. This is the committed, deterministic terrain bake, already wired as `npm run build:terrain` in package.json; nothing further to promote.
//
// Bakes the Duluth terrain: reads the pinned Terrarium elevation tiles that cover the
// map area (this bake makes no request: the data updater fetches the tiles, scripts/lib/update/),
// crops them losslessly (the output keeps the Terrarium RGB encoding)
// and writes public/terrain/duluth.png plus public/terrain/duluth.json. The tile maths
// (which tiles a crop needs, the outer square) is in scripts/lib/terrain-tiles.mjs, shared with the updater's plan.
//
// It also bakes a wider, coarser OUTER terrain for the disc around the map: the square
// that bounds a disc of radius DISC_RADIUS_WIDTHS map widths, centred on the map, cut from
// zoom 9 tiles, written as public/terrain/duluth-outer.png plus duluth-outer.json. The
// outer metadata carries `discRadiusInnerWidths`, so the radius is set in this file only.
//
// DESPIKE (outer terrain only): the zoom 9 source tiles hold stray single-pixel pits and
// spikes (hundreds of metres off their neighbours, for example -359 m beside 351 m) that render
// as dark specks. This step REDUCES and CHANGES data: a pixel that differs from the median of
// its 3x3 neighbourhood by more than DESPIKE_THRESHOLD_M is replaced by that median (a
// neighbour's own RGB, so nothing is re-encoded). Medians come from the unmodified input in one
// pass, so scan order cannot matter. The count is recorded in duluth-outer.json as `despike`;
// min/max elevation are taken after it. The inner terrain is never filtered. See scripts/lib/despike.mjs.
//
// Deterministic: no clock, no randomness, no network. The same tiles give the same bytes. A missing store, or a tile that does not
// match the manifest, stops the bake with a plain message that names the updater command that fetches the tiles.
//
//   node scripts/build-terrain.mjs [--zoom 11] [--outer-zoom 9]
//
// Elevation metres = R*256 + G + B/256 - 32768.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { assertPageCanRead } from './lib/bake-gate.mjs';
import { despikeElevation } from './lib/despike.mjs';
import { OuterTerrainJsonSchema, TerrainJsonSchema } from './lib/page-schemas.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';
import { TILE_SIZE, cropBox, globalPxToLonLat, outerCropBox, readPinnedTiles, storeProblem, tileLabel, tilesFor } from './lib/terrain-tiles.mjs';

// Same numbers as MAP_BOUNDS in src/contract.ts. Keep the two in step.
const BOUNDS = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };

const SOURCE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ATTRIBUTION = 'Terrain: Mapzen/Tilezen terrain tiles hosted on AWS Open Data; elevation from USGS 3DEP and other public sources.';
const TILE = TILE_SIZE;
// The disc around the map spans three map widths: radius = 1.5 x the inner map width.
// The outer square's half side is this many inner widths, in any zoom's pixels.
const DISC_RADIUS_WIDTHS = 1.5;
// Outer terrain despike: 3x3 median, replace when more than this far from it (metres).
const DESPIKE_WINDOW = 3;
const DESPIKE_THRESHOLD_M = 60;

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const outDir = join(root, 'public', 'terrain');

function parseZoom(argv, flag, fallback) {
  const i = argv.indexOf(flag);
  if (i === -1) return fallback;
  const z = Number(argv[i + 1]);
  if (!Number.isInteger(z) || z < 1 || z > 15) throw new Error(`${flag} must be an integer from 1 to 15, got ${argv[i + 1]}`);
  return z;
}

const readText = (rel) => (existsSync(join(root, rel)) ? readFileSync(join(root, rel), 'utf8') : null);
const readBytes = (rel) => (existsSync(join(root, rel)) ? readFileSync(join(root, rel)) : null);

/**
 * Read the pinned tiles for the global-pixel box [x0, x1) x [y0, y1) at `zoom` (each checked against data/raw/terrain-tiles-inputs.json first),
 * copy the pixels losslessly into a PNG and collect the elevation statistics. `fixedWaterLevelM`, when given,
 * is used as the lake level instead of the most common elevation. `despikeThresholdM`, when
 * given, runs the despike step (see the header) before any statistics are taken.
 */
async function bakeCrop(zoom, x0, y0, x1, y1, fixedWaterLevelM, despikeThresholdM) {
  const width = x1 - x0;
  const height = y1 - y0;

  // Column-major (x outer, y inner), so the list is already ordered by (z, x, y): the same function the updater's plan uses.
  const wanted = tilesFor({ zoom, originPx: { x: x0, y: y0 }, width, height }, TILE);

  console.log(`zoom ${zoom}: crop ${width} x ${height} px, ${wanted.length} tiles`);
  const pinned = readPinnedTiles(wanted, { readText, readBytes });
  const tiles = wanted.map((t) => {
    const bytes = pinned.get(tileLabel(t));
    const png = PNG.sync.read(bytes);
    if (png.width !== TILE || png.height !== TILE) throw new Error(storeProblem(`tile ${tileLabel(t)} is ${png.width}x${png.height}, not ${TILE}x${TILE}`));
    return { z: t.z, x: t.x, y: t.y, png, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const tileAt = new Map(tiles.map((t) => [`${t.x}/${t.y}`, t]));

  // Lossless crop: copy RGB pixel for pixel.
  const out = new PNG({ width, height, colorType: 2, inputHasAlpha: false });
  const elev = new Float32Array(width * height);
  for (let j = 0; j < height; j++) {
    const gy = y0 + j;
    const ty = Math.floor(gy / TILE);
    const py = gy - ty * TILE;
    for (let i = 0; i < width; i++) {
      const gx = x0 + i;
      const tx = Math.floor(gx / TILE);
      const tile = tileAt.get(`${tx}/${ty}`);
      const s = (py * TILE + (gx - tx * TILE)) * 4;
      const d = (j * width + i) * 4;
      const r = tile.png.data[s];
      const g = tile.png.data[s + 1];
      const b = tile.png.data[s + 2];
      out.data[d] = r;
      out.data[d + 1] = g;
      out.data[d + 2] = b;
      out.data[d + 3] = 255;
      elev[j * width + i] = terrariumMetres(r, g, b);
    }
  }

  // Despike (outer only): copy each flagged pixel's RGB from its median neighbour, read from the original.
  let despiked = null;
  if (despikeThresholdM !== undefined) {
    const original = Buffer.from(out.data);
    const { source, replaced } = despikeElevation(elev, width, height, despikeThresholdM);
    const before = Float32Array.from(elev);
    for (let p = 0; p < source.length; p++) {
      const q = source[p];
      if (q < 0) continue;
      for (let c = 0; c < 3; c++) out.data[p * 4 + c] = original[q * 4 + c];
      elev[p] = before[q];
    }
    despiked = { window: DESPIKE_WINDOW, thresholdM: despikeThresholdM, replaced };
  }

  const hist = new Map();
  let minElev = Infinity;
  let maxElev = -Infinity;
  for (let k = 0; k < elev.length; k++) {
    const e = elev[k];
    if (e < minElev) minElev = e;
    if (e > maxElev) maxElev = e;
    const key = Math.round(e * 10); // tenths of a metre, integer key
    hist.set(key, (hist.get(key) ?? 0) + 1);
  }

  // Lake Superior surface: the most common elevation, if it covers over 5% of the pixels.
  let modeKey = null;
  let modeCount = 0;
  for (const [key, count] of hist) {
    if (count > modeCount || (count === modeCount && key < modeKey)) {
      modeKey = key;
      modeCount = count;
    }
  }
  const total = width * height;
  const ownWaterLevelM = modeCount / total > 0.05 ? modeKey / 10 : null;
  const waterLevelM = fixedWaterLevelM === undefined ? ownWaterLevelM : fixedWaterLevelM;

  let belowWater = 0;
  if (waterLevelM !== null) {
    for (let k = 0; k < elev.length; k++) if (elev[k] < waterLevelM - 1) belowWater++;
  }

  const pngBytes = PNG.sync.write(out, { colorType: 2, inputColorType: 6, inputHasAlpha: true, deflateLevel: 9 });
  const outputSha256 = createHash('sha256').update(pngBytes).digest('hex');

  const nwEdge = globalPxToLonLat(x0, y0, zoom);
  const seEdge = globalPxToLonLat(x1, y1, zoom);
  return {
    zoom,
    x0,
    y0,
    width,
    height,
    tiles,
    pngBytes,
    outputSha256,
    despiked,
    bounds: { west: nwEdge.lon, east: seEdge.lon, south: seEdge.lat, north: nwEdge.lat },
    minElevM: Math.round(minElev * 100) / 100,
    maxElevM: Math.round(maxElev * 100) / 100,
    waterLevelM,
    ownWaterLevelM,
    modeCount,
    belowWater,
    total,
  };
}

function report(label, crop) {
  console.log(`wrote public/terrain/${label}.png  ${crop.width} x ${crop.height} px  ${crop.pngBytes.length} bytes (${(crop.pngBytes.length / 1048576).toFixed(2)} MiB)`);
  if (crop.despiked) console.log(`despike: ${crop.despiked.window}x${crop.despiked.window} median, threshold ${crop.despiked.thresholdM} m, ${crop.despiked.replaced} pixels replaced`);
  console.log(
    `elevation ${crop.minElevM} .. ${crop.maxElevM} m, waterLevelM ${crop.waterLevelM} (own most common level ${crop.ownWaterLevelM}, ${((crop.modeCount / crop.total) * 100).toFixed(1)}% of pixels)`,
  );
  if (crop.waterLevelM === null) {
    console.log('bathymetry check: skipped (no dominant water level)');
  } else if (crop.belowWater > 0) {
    console.log(`BATHYMETRY PRESENT: ${crop.belowWater} pixels (${((crop.belowWater / crop.total) * 100).toFixed(2)}%) are more than 1 m below ${crop.waterLevelM} m`);
  } else {
    console.log(`bathymetry: none (no pixel is below ${crop.waterLevelM - 1} m)`);
  }
}

const zoom = parseZoom(process.argv.slice(2), '--zoom', 11);
const outerZoom = parseZoom(process.argv.slice(2), '--outer-zoom', 9);
if (outerZoom >= zoom) throw new Error(`--outer-zoom (${outerZoom}) must be lower than --zoom (${zoom})`);

// Inner crop: the map bounds at `zoom`.
const { x0, y0, x1, y1 } = cropBox(BOUNDS, zoom);
const inner = await bakeCrop(zoom, x0, y0, x1, y1);

// Outer crop: the square that bounds the disc, centred on the inner crop. Web-Mercator pixels
// scale by 2 per zoom level, and the world frame is linear in them, so the half side is
// DISC_RADIUS_WIDTHS inner widths in every zoom. Water level: the same lake, so the inner value.
const box = outerCropBox({ x0, y0, width: inner.width, height: inner.height }, zoom, outerZoom, DISC_RADIUS_WIDTHS);
const outer = await bakeCrop(outerZoom, box.x0, box.y0, box.x1, box.y1, inner.waterLevelM, DESPIKE_THRESHOLD_M);

const sharedMeta = (crop) => ({
  zoom: crop.zoom,
  originPx: { x: crop.x0, y: crop.y0 },
  width: crop.width,
  height: crop.height,
  bounds: crop.bounds,
});
const tail = (crop) => ({
  encoding: 'terrarium',
  minElevM: crop.minElevM,
  maxElevM: crop.maxElevM,
  waterLevelM: crop.waterLevelM,
  tiles: crop.tiles.map((t) => ({ z: t.z, x: t.x, y: t.y, sha256: t.sha256 })),
  outputSha256: crop.outputSha256,
  source: SOURCE,
  attribution: ATTRIBUTION,
});
const innerMeta = { ...sharedMeta(inner), ...tail(inner) };
const outerMeta = { ...sharedMeta(outer), discRadiusInnerWidths: DISC_RADIUS_WIDTHS, despike: outer.despiked, ...tail(outer) };

// The page's own schema parses each sidecar about to be written, before any file changes.
const innerText = JSON.stringify(innerMeta, null, 2) + '\n';
const outerText = JSON.stringify(outerMeta, null, 2) + '\n';
assertPageCanRead(TerrainJsonSchema, innerText, 'public/terrain/duluth.json');
assertPageCanRead(OuterTerrainJsonSchema, outerText, 'public/terrain/duluth-outer.json');

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'duluth.png'), inner.pngBytes);
writeFileSync(join(outDir, 'duluth.json'), innerText);
writeFileSync(join(outDir, 'duluth-outer.png'), outer.pngBytes);
writeFileSync(join(outDir, 'duluth-outer.json'), outerText);

report('duluth', inner);
report('duluth-outer', outer);
