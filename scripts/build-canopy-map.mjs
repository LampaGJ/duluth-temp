#!/usr/bin/env node
// @manipulation build-canopy-map
//   in:     two pinned canopy PNGs baked from USGS 3DEP lidar (data/raw/canopy-inner.png, canopy-outer.png, pinned by data/raw/canopy-inputs.json,
//           made by scripts/build-canopy.mjs) and the baked elevation grids they were cut for (public/terrain/duluth.png + .json,
//           duluth-outer.png + .json: the grid identity and the water level)
//   out:    public/terrain/duluth-canopy.png + .json (inner) and public/terrain/duluth-outer-canopy.png + .json (outer): the canopy maps the
//           page's ground shader draws forest from (R = cover in 32 levels, G = canopy height in 2 m steps, B = 0)
//   effect: reduces (a 3 x 3 box smoothing of cover and cover-weighted height, then cover 0..255 to 16 levels and quarter metres to 2 m steps;
//           water and cells with no lidar answer to zero; one pixel per elevation cell, the same grids; no randomness, so the same inputs
//           give the same bytes)
// @pocTriage: not a throwaway. This is the committed, deterministic canopy-map bake, wired as `npm run build:canopy-map` in package.json; nothing further to promote.
//
// The script stops before writing anything when a pinned canopy PNG no longer matches data/raw/canopy-inputs.json, when it was cut for a
// different elevation grid, or when an output would exceed its byte budget. No clock, no network, no random numbers.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { decodeCanopyPixel } from './lib/canopy.mjs';
import { COVER_LEVELS, HEIGHT_MAX_M, HEIGHT_STEP_M, WATER_MARGIN_M, encodeCanopyMapPixel, smoothCanopy } from './lib/canopy-map.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const terrainDir = join(root, 'public', 'terrain');
const rawDir = join(root, 'data', 'raw');

const FORMAT = 'duluth-canopy-map';
const VERSION = 1;
const MAPS = [
  { canopy: 'canopy-inner', elevation: 'duluth', out: 'duluth-canopy', budget: 450_000 },
  { canopy: 'canopy-outer', elevation: 'duluth-outer', out: 'duluth-outer-canopy', budget: 300_000 },
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const rel = (path) => path.slice(root.length + 1);

function readElevation(name) {
  const meta = readJson(join(terrainDir, `${name}.json`));
  const pngPath = join(terrainDir, `${name}.png`);
  const bytes = readFileSync(pngPath);
  if (sha256(bytes) !== meta.outputSha256) throw new Error(`STOP: ${rel(pngPath)} does not match the outputSha256 in its sidecar`);
  const png = PNG.sync.read(bytes);
  if (png.width !== meta.width || png.height !== meta.height) throw new Error(`STOP: ${rel(pngPath)} is ${png.width}x${png.height}, its sidecar says ${meta.width}x${meta.height}`);
  if (typeof meta.waterLevelM !== 'number') throw new Error(`STOP: ${name}.json has no waterLevelM`);
  return { meta, png, bytes, pngPath };
}

function bake(spec, manifest, codeSha) {
  const elevation = readElevation(spec.elevation);
  const entry = manifest.grids?.find((g) => g.name === spec.canopy);
  if (!entry) throw new Error(`STOP: data/raw/canopy-inputs.json has no grid named ${spec.canopy}`);
  const path = join(rawDir, entry.file);
  if (!existsSync(path)) throw new Error(`STOP: ${rel(path)} is missing`);
  const bytes = readFileSync(path);
  if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
    throw new Error(`STOP: ${rel(path)} no longer matches data/raw/canopy-inputs.json (sha256 ${sha256(bytes)}, recorded ${entry.sha256})`);
  }
  if (entry.elevationSha256 !== sha256(elevation.bytes)) throw new Error(`STOP: ${rel(path)} was baked for a different elevation grid than ${rel(elevation.pngPath)}`);
  const src = PNG.sync.read(bytes);
  const { width, height, zoom, originPx, waterLevelM } = elevation.meta;
  if (src.width !== width || src.height !== height) throw new Error(`STOP: ${rel(path)} is ${src.width}x${src.height}, the elevation grid is ${width}x${height}`);

  const out = new PNG({ width, height, colorType: 2, inputHasAlpha: true });
  const cells = new Array(width * height);
  const water = new Array(width * height);
  const e = elevation.png.data;
  let forestCells = 0;
  let waterCells = 0;
  for (let p = 0; p < width * height; p++) {
    const o = p * 4;
    water[p] = terrariumMetres(e[o], e[o + 1], e[o + 2]) <= waterLevelM + WATER_MARGIN_M;
    if (water[p]) waterCells++;
    cells[p] = decodeCanopyPixel(src.data[o], src.data[o + 1], src.data[o + 2]);
  }
  const smooth = smoothCanopy(cells, water, width, height);
  for (let p = 0; p < width * height; p++) {
    const o = p * 4;
    const [r, g, b] = encodeCanopyMapPixel(smooth[p], water[p]);
    if (r > 0) forestCells++;
    out.data[o] = r;
    out.data[o + 1] = g;
    out.data[o + 2] = b;
    out.data[o + 3] = 255;
  }
  const png = PNG.sync.write(out, { colorType: 2, inputHasAlpha: true, deflateLevel: 9, filterType: -1 });
  if (png.length > spec.budget) throw new Error(`STOP: ${spec.out}.png would be ${png.length} bytes, over its budget of ${spec.budget}`);
  const inputs = [
    { path: rel(path), bytes: bytes.length, sha256: sha256(bytes) },
    { path: rel(elevation.pngPath), bytes: elevation.bytes.length, sha256: sha256(elevation.bytes) },
  ];
  const sidecar = {
    format: FORMAT,
    version: VERSION,
    grid: { zoom, originPx, width, height },
    encoding: {
      coverChannel: 'r',
      coverLevels: COVER_LEVELS,
      heightChannel: 'g',
      heightStepM: HEIGHT_STEP_M,
      heightMaxM: HEIGHT_MAX_M,
      note: 'cover = round(r / 255 x (coverLevels - 1)) / (coverLevels - 1); canopy height m = g x heightStepM; b is 0. Cover and height are 3 x 3 box-smoothed before quantising. Zero on water (ground at or below waterLevelM + waterMarginM) and where lidar has no answer.',
    },
    waterLevelM,
    waterMarginM: WATER_MARGIN_M,
    stats: { cells: width * height, forestCells, waterCells },
    png: { file: `${spec.out}.png`, bytes: png.length, sha256: sha256(png) },
    inputs,
    inputHash: sha256(inputs.map((i) => `${i.path} ${i.sha256}\n`).join('')),
    codeSha256: codeSha,
    source: 'USGS 3DEP lidar canopy cover and height (data/raw/canopy-inputs.json), public domain',
  };
  return { png, json: `${JSON.stringify(sidecar, null, 2)}\n` };
}

function main() {
  const manifest = readJson(join(rawDir, 'canopy-inputs.json'));
  const codeSha = sha256(
    ['scripts/build-canopy-map.mjs', 'scripts/lib/canopy-map.mjs', 'scripts/lib/canopy.mjs', 'scripts/lib/terrarium.mjs']
      .map((f) => `${f} ${sha256(readFileSync(join(root, f)))}\n`)
      .join(''),
  );
  // Bake everything before writing anything, so a STOP leaves the old pair in place.
  const results = MAPS.map((spec) => ({ spec, ...bake(spec, manifest, codeSha) }));
  for (const { spec, png, json } of results) {
    const pngPath = join(terrainDir, `${spec.out}.png`);
    const jsonPath = join(terrainDir, `${spec.out}.json`);
    writeFileSync(pngPath, png);
    writeFileSync(jsonPath, json);
    console.log(`${rel(pngPath)}: ${png.length} bytes (budget ${spec.budget}), sha256 ${sha256(png)}`);
    console.log(`${rel(jsonPath)}: ${Buffer.byteLength(json)} bytes, sha256 ${sha256(Buffer.from(json))}`);
  }
}

main();
