#!/usr/bin/env node
// @pocTriage: not a throwaway. This is the committed, deterministic terrain bake, already wired as `npm run build:terrain` in package.json; nothing further to promote.
//
// Bakes the Duluth terrain: fetches the Terrarium elevation tiles that cover the
// map area, crops them losslessly (the output keeps the Terrarium RGB encoding)
// and writes public/terrain/duluth.png plus public/terrain/duluth.json.
//
// Deterministic: no clock, no randomness. The same tiles give the same bytes.
//
//   node scripts/build-terrain.mjs [--zoom 12]
//
// Elevation metres = R*256 + G + B/256 - 32768.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

// Same numbers as MAP_BOUNDS in src/contract.ts. Keep the two in step.
const BOUNDS = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };

const TILE_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const SOURCE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ATTRIBUTION =
  'Terrain: Mapzen/Tilezen terrain tiles hosted on AWS Open Data; elevation from USGS 3DEP and other public sources.';
const TILE = 256;
const CONCURRENCY = 4;

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'public', 'terrain');

function parseZoom(argv) {
  const i = argv.indexOf('--zoom');
  if (i === -1) return 12;
  const z = Number(argv[i + 1]);
  if (!Number.isInteger(z) || z < 1 || z > 15) throw new Error(`--zoom must be an integer from 1 to 15, got ${argv[i + 1]}`);
  return z;
}

/** Global Web-Mercator pixel at zoom z (fractional). */
function lonLatToGlobalPx(lon, lat, z) {
  const n = TILE * 2 ** z;
  const phi = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
  return { x, y };
}

function globalPxToLonLat(x, y, z) {
  const n = TILE * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lon, lat };
}

async function fetchTile(z, x, y) {
  const url = TILE_URL(z, x, y);
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const png = PNG.sync.read(bytes);
      if (png.width !== TILE || png.height !== TILE) throw new Error(`unexpected tile size ${png.width}x${png.height}`);
      return { z, x, y, png, sha256: createHash('sha256').update(bytes).digest('hex') };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw new Error(`tile ${url} failed: ${lastErr?.message ?? lastErr}`);
}

async function fetchAll(list) {
  const out = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      const t = list[i];
      out[i] = await fetchTile(t.z, t.x, t.y);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return out;
}

const zoom = parseZoom(process.argv.slice(2));

const nw = lonLatToGlobalPx(BOUNDS.west, BOUNDS.north, zoom);
const se = lonLatToGlobalPx(BOUNDS.east, BOUNDS.south, zoom);
const x0 = Math.floor(nw.x);
const y0 = Math.floor(nw.y);
const x1 = Math.ceil(se.x);
const y1 = Math.ceil(se.y);
const width = x1 - x0;
const height = y1 - y0;

const tx0 = Math.floor(x0 / TILE);
const ty0 = Math.floor(y0 / TILE);
const tx1 = Math.floor((x1 - 1) / TILE);
const ty1 = Math.floor((y1 - 1) / TILE);
// Built column-major (x outer, y inner), so the list is already ordered by (z, x, y).
const wanted = [];
for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) wanted.push({ z: zoom, x: tx, y: ty });

console.log(`zoom ${zoom}: crop ${width} x ${height} px, ${wanted.length} tiles`);
const tiles = await fetchAll(wanted);
const tileAt = new Map(tiles.map((t) => [`${t.x}/${t.y}`, t]));

// Lossless crop: copy RGB pixel for pixel.
const out = new PNG({ width, height, colorType: 2, inputHasAlpha: false });
const hist = new Map();
let minElev = Infinity;
let maxElev = -Infinity;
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
    const e = r * 256 + g + b / 256 - 32768;
    elev[j * width + i] = e;
    if (e < minElev) minElev = e;
    if (e > maxElev) maxElev = e;
    const key = Math.round(e * 10); // tenths of a metre, integer key
    hist.set(key, (hist.get(key) ?? 0) + 1);
  }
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
const waterLevelM = modeCount / total > 0.05 ? modeKey / 10 : null;

let belowWater = 0;
if (waterLevelM !== null) {
  for (let k = 0; k < elev.length; k++) if (elev[k] < waterLevelM - 1) belowWater++;
}

const pngBytes = PNG.sync.write(out, { colorType: 2, inputColorType: 6, inputHasAlpha: true, deflateLevel: 9 });
const outputSha256 = createHash('sha256').update(pngBytes).digest('hex');

const nwEdge = globalPxToLonLat(x0, y0, zoom);
const seEdge = globalPxToLonLat(x1, y1, zoom);
const meta = {
  zoom,
  originPx: { x: x0, y: y0 },
  width,
  height,
  bounds: { west: nwEdge.lon, east: seEdge.lon, south: seEdge.lat, north: nwEdge.lat },
  encoding: 'terrarium',
  minElevM: Math.round(minElev * 100) / 100,
  maxElevM: Math.round(maxElev * 100) / 100,
  waterLevelM,
  tiles: tiles.map((t) => ({ z: t.z, x: t.x, y: t.y, sha256: t.sha256 })),
  outputSha256,
  source: SOURCE,
  attribution: ATTRIBUTION,
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'duluth.png'), pngBytes);
writeFileSync(join(outDir, 'duluth.json'), JSON.stringify(meta, null, 2) + '\n');

console.log(`wrote public/terrain/duluth.png  ${width} x ${height} px  ${pngBytes.length} bytes (${(pngBytes.length / 1048576).toFixed(2)} MiB)`);
console.log(`elevation ${meta.minElevM} .. ${meta.maxElevM} m, waterLevelM ${waterLevelM} (${((modeCount / total) * 100).toFixed(1)}% of pixels)`);
if (waterLevelM === null) {
  console.log('bathymetry check: skipped (no dominant water level)');
} else if (belowWater > 0) {
  console.log(`BATHYMETRY PRESENT: ${belowWater} pixels (${((belowWater / total) * 100).toFixed(2)}%) are more than 1 m below ${waterLevelM} m`);
} else {
  console.log(`bathymetry: none (no pixel is below ${waterLevelM - 1} m)`);
}
