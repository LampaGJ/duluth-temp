#!/usr/bin/env node
// @manipulation build-trees
//   in:     two small PNG renditions of the same USGS NAIP imagery the map's photo uses (data/raw/trees-inner.png,
//           data/raw/trees-outer.png, pinned by data/raw/trees-inputs.json), the baked elevation grids
//           (public/terrain/duluth.png + .json, duluth-outer.png + .json) and the photo sidecars (the Web Mercator boxes)
//   out:    public/terrain/duluth-trees.bin (10-byte tree records) + duluth-trees.json (layout, counts, parameters, input hashes)
//   effect: reduces (a few tens of thousands of simulated trees from millions of pixels; position jitter, height, type and the
//           keep test come from a seeded random stream, one stream per block, so the same inputs give the same bytes)
// @pocTriage: not a throwaway. This is the committed, deterministic tree-cover bake, wired as `npm run build:trees` in package.json; nothing further to promote.
//
// Simulated tree cover in the manner of the far-field "context trees" of the maintainer's spiritmountain project
// (scripts/ingest/context-trees.ts), adapted to a much larger area. The aerial photo says where forest is, by its
// greenness; this places one tree per forest block, on a lattice of square blocks:
//
//   inner map:  blocks of INNER_BLOCK_M (200 m) over the inner rectangle, kept with probability 0.85
//   outer disc: blocks of OUTER_BLOCK_M (600 m) over the disc square, outside the inner rectangle and no farther than
//               0.88 R from the centre (nothing is placed in the fading rim), kept with probability 0.85 x 0.9^k, where k
//               counts 5 km rings outward from the inner rectangle's edge
//
// A block is forest when its mean photo greenness (g - max(r, b)) / 255 reaches GREEN_MIN, its centre is more than 1 m
// above the water level, and its pixels are not black no-data. A tree is jittered within its block, takes a height of
// 8 to 22 m from the greenness (10% jitter), a type (0 to 2 broadleaf, 3 and 4 conifer, 70% broadleaf) and the block's
// mean photo colour x 0.85 as its tint. A tree whose jittered position falls on water is dropped.
//
// Ground elevation is not stored: the page samples it from the elevation grids it already has.
//
// INPUT PIXELS. Node has no JPEG decoder here, so the bake reads a reduced PNG rendition from the same service as the photo
// (USGSNAIPPlus exportImage, format=png, the same Web Mercator boxes as the photo sidecars): about 438 x 373 px for the inner
// box and 438 x 438 px for the outer square. The two PNGs are committed under data/raw/ and are the pinned inputs; they are
// not served by the page. If they exist the script reads them and fetches nothing.
//
// DETERMINISM. No clock, no Math.random. The fetch date is the `--date` argument and is needed only when fetching. The
// service's mosaic can change without notice, so with `--fetch`, if the newly fetched bytes differ from the committed ones the
// script STOPS before writing anything unless `--update` is passed. Pinned files that no longer match their recorded sha256
// always stop the script.
//
//   node scripts/build-trees.mjs                                   # bake from the committed inputs
//   node scripts/build-trees.mjs --fetch --date YYYY-MM-DD [--update]   # (re)download the two PNGs first
//   options: --green-min 0.055  --block-m 200  --outer-block-m 600   (recorded in duluth-trees.json)
//
// LIMITS. At most MAX_TREES trees and MAX_BIN_BYTES for the .bin; over either, the script refuses to write: raise the block sizes.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { terrariumMetres } from './lib/terrarium.mjs';
import {
  BASE_DENSITY,
  DEFAULT_PARAMS,
  RING_DECAY,
  TREE_RECORD_BYTES,
  TREE_TYPE_COUNT,
  bilinearHeight,
  blockMean,
  isForest,
  keepProbability,
  packTrees,
  ringIndex,
  treeForBlock,
  worldFrame,
} from './lib/trees.mjs';

const SERVICE = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';
const SOURCE_NAME = 'USGS NAIPPlus ImageServer';
const LICENCE = 'Public domain (USGS NAIP)';
const ATTRIBUTION = 'Aerial imagery: USGS National Agriculture Imagery Program (NAIP), public domain.';
const USER_AGENT = 'duluth-temp-map/0.1 (static demo)';

/** Reduced renditions of the photo: pixels across the inner box (the height follows its aspect) and across the outer square. */
const INNER_RAW_WIDTH = 438;
const OUTER_RAW_SIDE = 438;
const MAX_RAW_BYTES = 1_200_000;

/** The block sides, metres, and the cut-offs of the outer disc. */
const INNER_BLOCK_M = 200;
const OUTER_BLOCK_M = 600;
/** Nothing is placed farther than this share of the disc radius: the rim fades out between 0.9 R and R. */
const DISC_LIMIT = 0.88;
/** Width of one thinning ring outward from the inner rectangle's edge, km. */
const RING_KM = 5;
/** Only land more than this far above the water level is wooded, metres. */
const WATER_MARGIN_M = 1;
/** A block whose photo pixels are more than this share black no-data is skipped. */
const MAX_NODATA_SHARE = 0.5;

const MAX_TREES = 60_000;
const MAX_BIN_BYTES = 650_000;
const TREES_SEED = DEFAULT_PARAMS.seed;

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const terrainDir = join(root, 'public', 'terrain');
const rawDir = join(root, 'data', 'raw');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const rel = (path) => path.slice(root.length + 1);

function parseArgs(argv) {
  const value = (name) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const number = (name, fallback, ok) => {
    const raw = value(name);
    if (raw === undefined) return fallback;
    const v = Number(raw);
    if (!ok(v)) throw new Error(`${name} is not valid: ${raw}`);
    return v;
  };
  const date = value('--date');
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date must be YYYY-MM-DD');
  return {
    fetch: argv.includes('--fetch'),
    update: argv.includes('--update'),
    date,
    greenMin: number('--green-min', DEFAULT_PARAMS.greenMin, (v) => v > 0 && v < 1),
    innerBlockM: number('--block-m', INNER_BLOCK_M, (v) => v >= 50 && v <= 2000),
    outerBlockM: number('--outer-block-m', OUTER_BLOCK_M, (v) => v >= 100 && v <= 5000),
  };
}

// ---- pinned input pixels --------------------------------------------------------------------------

/** The Web Mercator box and elevation grid a photo sidecar records, checked against the elevation sidecar it was cut for. */
function photoBox(photoName, elevation) {
  const p = readJson(join(terrainDir, `${photoName}.json`));
  const g = p.grid;
  if (g.zoom !== elevation.zoom || g.originPx.x !== elevation.originPx.x || g.originPx.y !== elevation.originPx.y || g.width !== elevation.width || g.height !== elevation.height) {
    throw new Error(`${photoName}.json was cut for a different elevation grid than the one on disk`);
  }
  return { bbox: p.bbox, aspect: p.width / p.height };
}

function pngUrl(bbox, width, height) {
  const q = new URLSearchParams({
    bbox: `${bbox.xmin},${bbox.ymin},${bbox.xmax},${bbox.ymax}`,
    bboxSR: '3857',
    imageSR: '3857',
    size: `${width},${height}`,
    format: 'png',
    f: 'image',
  });
  return `${SERVICE}?${q.toString().replaceAll('%2C', ',')}`;
}

async function fetchPng(url, width, height) {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      // ArcGIS answers some errors with HTTP 200 and a JSON or HTML body: insist on a PNG of the size asked for.
      let png;
      try {
        png = PNG.sync.read(bytes);
      } catch {
        throw new Error(`the response is not a PNG (${res.headers.get('content-type')}, ${bytes.length} bytes): ${bytes.subarray(0, 200).toString('utf8')}`);
      }
      if (png.width !== width || png.height !== height) throw new Error(`the PNG is ${png.width}x${png.height}, asked for ${width}x${height}`);
      return bytes;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw new Error(`imagery request ${url} failed: ${lastErr?.message ?? lastErr}`);
}

/**
 * The two pinned PNGs, decoded. Reads them from data/raw/; fetches (and pins) them only when they are missing or `--fetch`
 * is given. Writes nothing until it has decided for both, and stops on a change of bytes unless `--update`.
 */
async function loadRawImages(args, wanted) {
  const manifestPath = join(rawDir, 'trees-inputs.json');
  const manifest = existsSync(manifestPath) ? readJson(manifestPath) : { inputs: [] };
  const known = new Map(manifest.inputs.map((e) => [e.name, e]));
  const fetching = args.fetch || wanted.some((w) => !existsSync(w.path) || !known.has(w.name));

  if (!fetching) {
    return wanted.map((w) => {
      const bytes = readFileSync(w.path);
      const entry = known.get(w.name);
      if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
        throw new Error(`STOP: ${rel(w.path)} no longer matches data/raw/trees-inputs.json (sha256 ${sha256(bytes)}, recorded ${entry.sha256}). The pinned input was changed; restore it, or re-pin it with --fetch --date YYYY-MM-DD --update.`);
      }
      return { ...w, bytes, entry };
    });
  }

  if (!args.date) throw new Error('--date YYYY-MM-DD is required to fetch the input PNGs (this script never reads the clock). Example: npm run build:trees -- --fetch --date 2026-11-28');
  const fetched = [];
  for (const w of wanted) {
    console.log(`fetching ${w.name}: ${w.width} x ${w.height} px`);
    fetched.push({ ...w, bytes: await fetchPng(w.url, w.width, w.height) });
  }
  const changed = fetched.filter((f) => existsSync(f.path) && sha256(readFileSync(f.path)) !== sha256(f.bytes));
  if (changed.length > 0 && !args.update) {
    for (const f of changed) console.error(`STOP: ${rel(f.path)} already exists and the service now returns different bytes (new sha256 ${sha256(f.bytes)}, ${f.bytes.length} bytes).`);
    console.error('The imagery mosaic changed. Nothing was written. Review the change, then run again with --update to accept it.');
    process.exit(1);
  }
  const total = fetched.reduce((n, f) => n + f.bytes.length, 0);
  if (total > MAX_RAW_BYTES) throw new Error(`the two input PNGs are ${total} bytes together, over the budget of ${MAX_RAW_BYTES}`);

  mkdirSync(rawDir, { recursive: true });
  const entries = fetched.map((f) => {
    const old = known.get(f.name);
    const same = old && old.sha256 === sha256(f.bytes) && existsSync(f.path);
    if (!same) writeFileSync(f.path, f.bytes);
    return same
      ? old
      : {
          name: f.name,
          source: SOURCE_NAME,
          requestUrl: f.url,
          width: f.width,
          height: f.height,
          bboxSR: 3857,
          bbox: f.bbox,
          sha256: sha256(f.bytes),
          bytes: f.bytes.length,
          capturedOn: args.date,
          licence: LICENCE,
          attribution: ATTRIBUTION,
        };
  });
  const next = JSON.stringify({ inputs: entries }, null, 2) + '\n';
  if (!existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== next) writeFileSync(manifestPath, next);
  return fetched.map((f, i) => ({ ...f, entry: entries[i] }));
}

// ---- elevation ------------------------------------------------------------------------------------

/** A baked Terrarium grid: the sidecar, the file's sha256 and the raw metres (no water clamp). */
function readElevation(name) {
  const metaPath = join(terrainDir, `${name}.json`);
  const pngPath = join(terrainDir, `${name}.png`);
  const meta = readJson(metaPath);
  const bytes = readFileSync(pngPath);
  if (sha256(bytes) !== meta.outputSha256) throw new Error(`${rel(pngPath)} does not match the outputSha256 in its sidecar`);
  const png = PNG.sync.read(bytes);
  if (png.width !== meta.width || png.height !== meta.height) throw new Error(`${rel(pngPath)} is ${png.width}x${png.height}, its sidecar says ${meta.width}x${meta.height}`);
  const heights = new Float32Array(png.width * png.height);
  for (let p = 0; p < heights.length; p++) heights[p] = terrariumMetres(png.data[p * 4], png.data[p * 4 + 1], png.data[p * 4 + 2]);
  return { meta, heights, metaPath, pngPath };
}

// ---- placement --------------------------------------------------------------------------------------

async function main(args) {
  const innerEl = readElevation('duluth');
  const outerEl = readElevation('duluth-outer');
  const inner = innerEl.meta;
  const outer = outerEl.meta;
  const waterLevelM = inner.waterLevelM;
  if (typeof waterLevelM !== 'number') throw new Error('the inner elevation sidecar has no waterLevelM');
  const wf = worldFrame(inner);
  const hx = wf.widthKm / 2;
  const hz = wf.depthKm / 2;
  const radiusKm = outer.discRadiusInnerWidths * wf.widthKm;
  const zoomScale = 2 ** (inner.zoom - outer.zoom);

  const innerBox = photoBox('duluth-photo', inner);
  const outerBox = photoBox('duluth-outer-photo', outer);
  const innerRawH = Math.round(INNER_RAW_WIDTH / innerBox.aspect);
  const raws = await loadRawImages(args, [
    { name: 'trees-inner', path: join(rawDir, 'trees-inner.png'), width: INNER_RAW_WIDTH, height: innerRawH, bbox: innerBox.bbox, url: pngUrl(innerBox.bbox, INNER_RAW_WIDTH, innerRawH) },
    { name: 'trees-outer', path: join(rawDir, 'trees-outer.png'), width: OUTER_RAW_SIDE, height: OUTER_RAW_SIDE, bbox: outerBox.bbox, url: pngUrl(outerBox.bbox, OUTER_RAW_SIDE, OUTER_RAW_SIDE) },
  ]);
  const decode = (raw) => {
    const png = PNG.sync.read(raw.bytes);
    if (png.width !== raw.entry.width || png.height !== raw.entry.height) throw new Error(`${raw.name}.png is ${png.width}x${png.height}, the manifest says ${raw.entry.width}x${raw.entry.height}`);
    return { width: png.width, height: png.height, data: png.data };
  };
  const innerImg = decode(raws[0]);
  const outerImg = decode(raws[1]);

  /** The global pixel box (inner zoom) that a photo covers, and the photo. */
  const innerPx = { x0: inner.originPx.x, y0: inner.originPx.y, w: inner.width, h: inner.height, img: innerImg };
  const outerPx = { x0: outer.originPx.x * zoomScale, y0: outer.originPx.y * zoomScale, w: outer.width * zoomScale, h: outer.height * zoomScale, img: outerImg };

  const insideInner = (x, z) => Math.abs(x) <= hx && Math.abs(z) <= hz;
  /** Raw ground height, metres, at a world position: the inner grid (clamped to its edge) or the outer grid. */
  const innerGround = (x, z) => bilinearHeight(innerEl.heights, inner.width, inner.height, x / wf.kmPerPx + inner.width / 2, z / wf.kmPerPx + inner.height / 2);
  const outerGround = (x, z) => {
    const p = wf.worldToPx(x, z);
    return bilinearHeight(outerEl.heights, outer.width, outer.height, p.x / zoomScale - outer.originPx.x, p.y / zoomScale - outer.originPx.y);
  };

  const params = { ...DEFAULT_PARAMS, greenMin: args.greenMin };
  const waterLimit = waterLevelM + WATER_MARGIN_M;

  /** One lattice of blocks over one area. */
  function placeArea({ label, blockKm, seed, cells, photo, ground, keepFor }) {
    const stats = { blocks: 0, offImage: 0, water: 0, noData: 0, land: 0, forest: 0, kept: 0, shoreDropped: 0 };
    const trees = [];
    for (const { ix, iz } of cells) {
      const cx = (ix + 0.5) * blockKm;
      const cz = (iz + 0.5) * blockKm;
      stats.blocks++;
      if (ground(cx, cz) <= waterLimit) {
        stats.water++;
        continue;
      }
      const a = wf.worldToPx(cx - blockKm / 2, cz - blockKm / 2);
      const b = wf.worldToPx(cx + blockKm / 2, cz + blockKm / 2);
      const sx = photo.img.width / photo.w;
      const sy = photo.img.height / photo.h;
      const mean = blockMean(photo.img, (a.x - photo.x0) * sx, (a.y - photo.y0) * sy, (b.x - photo.x0) * sx, (b.y - photo.y0) * sy);
      if (mean === null) {
        stats.offImage++;
        continue;
      }
      if (mean.nodataShare > MAX_NODATA_SHARE) {
        stats.noData++;
        continue;
      }
      stats.land++;
      if (isForest(mean.greenness, params.greenMin)) stats.forest++;
      const blockIndex = (iz + 2048) * 4096 + (ix + 2048);
      const tree = treeForBlock({ blockIndex, seed, cx, cz, blockKm, mean, keepP: keepFor(cx, cz), params });
      if (!tree) continue;
      if (ground(tree.x, tree.z) <= waterLimit) {
        stats.shoreDropped++;
        continue;
      }
      const p = wf.worldToPx(tree.x, tree.z);
      trees.push({
        fx: (p.x - outerPx.x0) / outerPx.w,
        fy: (p.y - outerPx.y0) / outerPx.h,
        heightM: tree.heightM,
        type: tree.type,
        r: tree.r,
        g: tree.g,
        b: tree.b,
      });
      stats.kept++;
    }
    console.log(`${label}: ${stats.blocks} blocks, ${stats.water} water, ${stats.noData + stats.offImage} no photo data, ${stats.land} land, ${stats.forest} forest (${((100 * stats.forest) / Math.max(1, stats.land)).toFixed(1)}% of land), ${stats.kept} trees (${stats.shoreDropped} dropped at the shore)`);
    return { trees, stats };
  }

  // Inner lattice: blocks anchored at the world origin, row by row from the north, whose centre is inside the inner rectangle.
  const innerKm = args.innerBlockM / 1000;
  const innerCells = [];
  for (let iz = Math.floor(-hz / innerKm); iz <= Math.ceil(hz / innerKm); iz++) {
    for (let ix = Math.floor(-hx / innerKm); ix <= Math.ceil(hx / innerKm); ix++) {
      if (insideInner((ix + 0.5) * innerKm, (iz + 0.5) * innerKm)) innerCells.push({ ix, iz });
    }
  }
  const innerPlaced = placeArea({
    label: 'inner',
    blockKm: innerKm,
    seed: TREES_SEED,
    cells: innerCells,
    photo: innerPx,
    ground: innerGround,
    keepFor: () => BASE_DENSITY,
  });

  // Outer lattice: coarser blocks whose centre is outside the inner rectangle and within DISC_LIMIT of the radius.
  const outerKm = args.outerBlockM / 1000;
  const outerCells = [];
  const reach = Math.ceil(radiusKm / outerKm);
  for (let iz = -reach; iz <= reach; iz++) {
    for (let ix = -reach; ix <= reach; ix++) {
      const cx = (ix + 0.5) * outerKm;
      const cz = (iz + 0.5) * outerKm;
      if (Math.hypot(cx, cz) > DISC_LIMIT * radiusKm || insideInner(cx, cz)) continue;
      outerCells.push({ ix, iz });
    }
  }
  const outerPlaced = placeArea({
    label: 'outer',
    blockKm: outerKm,
    // A separate stream from the inner lattice, so the two never share a block seed.
    seed: TREES_SEED + 1,
    cells: outerCells,
    photo: outerPx,
    ground: (x, z) => (insideInner(x, z) ? innerGround(x, z) : outerGround(x, z)),
    keepFor: (cx, cz) => keepProbability(ringIndex(Math.hypot(Math.max(Math.abs(cx) - hx, 0), Math.max(Math.abs(cz) - hz, 0)), RING_KM), BASE_DENSITY, RING_DECAY),
  });

  // ---- output ------------------------------------------------------------------------------------------
  const trees = [...innerPlaced.trees, ...outerPlaced.trees];
  const bin = Buffer.from(packTrees(trees));
  if (trees.length > MAX_TREES) throw new Error(`${trees.length} trees is over the cap of ${MAX_TREES}. Raise the block sizes (--block-m, --outer-block-m).`);
  if (bin.length > MAX_BIN_BYTES) throw new Error(`the .bin is ${bin.length} bytes, over the cap of ${MAX_BIN_BYTES}. Raise the block sizes.`);
  const byType = new Array(TREE_TYPE_COUNT).fill(0);
  for (const t of trees) byType[t.type]++;

  const inputFiles = [
    ...raws.map((r) => r.path),
    join(rawDir, 'trees-inputs.json'),
    innerEl.pngPath,
    innerEl.metaPath,
    outerEl.pngPath,
    outerEl.metaPath,
    join(terrainDir, 'duluth-photo.json'),
    join(terrainDir, 'duluth-outer-photo.json'),
  ];
  const hashed = (paths) => paths.map((p) => {
    const bytes = readFileSync(p);
    return { path: rel(p), bytes: bytes.length, sha256: sha256(bytes) };
  });
  const inputs = hashed(inputFiles);
  const code = hashed([join(here, 'build-trees.mjs'), join(here, 'lib', 'trees.mjs'), join(here, 'lib', 'terrarium.mjs')]);
  const share = (a, b) => (b === 0 ? 0 : Math.round((a / b) * 10000) / 10000);
  const forest = {
    innerLandBlocks: innerPlaced.stats.land,
    innerForestBlocks: innerPlaced.stats.forest,
    innerForestShare: share(innerPlaced.stats.forest, innerPlaced.stats.land),
    outerLandBlocks: outerPlaced.stats.land,
    outerForestBlocks: outerPlaced.stats.forest,
    outerForestShare: share(outerPlaced.stats.forest, outerPlaced.stats.land),
    forestShare: share(innerPlaced.stats.forest + outerPlaced.stats.forest, innerPlaced.stats.land + outerPlaced.stats.land),
  };
  const meta = {
    format: 'duluth-trees',
    version: 1,
    record: {
      bytes: TREE_RECORD_BYTES,
      littleEndian: true,
      fields: [
        { name: 'x', type: 'u16', note: 'across the box, 0 = west edge, 65535 = east edge' },
        { name: 'y', type: 'u16', note: 'down the box, 0 = north edge, 65535 = south edge' },
        { name: 'heightM', type: 'u8', note: 'tree height in metres' },
        { name: 'type', type: 'u8', note: '0 to 2 broadleaf, 3 and 4 conifer' },
        { name: 'r', type: 'u8', note: 'sRGB tint' },
        { name: 'g', type: 'u8' },
        { name: 'b', type: 'u8' },
        { name: 'reserved', type: 'u8', note: 'always 0' },
      ],
      order: 'inner-map trees first, then outer-disc trees; each in lattice order, north to south then west to east',
    },
    counts: { total: trees.length, inner: innerPlaced.trees.length, outer: outerPlaced.trees.length, byType },
    blocks: { innerM: args.innerBlockM, outerM: args.outerBlockM },
    box: {
      bboxSR: 3857,
      bbox: outerBox.bbox,
      note: 'the outer disc square, equal to the outer elevation grid; positions are fractions of it',
      grid: { zoom: outer.zoom, originPx: outer.originPx, width: outer.width, height: outer.height },
    },
    innerGrid: { zoom: inner.zoom, originPx: inner.originPx, width: inner.width, height: inner.height },
    params: {
      seed: TREES_SEED,
      outerSeed: TREES_SEED + 1,
      greenMin: params.greenMin,
      greenFull: params.greenFull,
      innerKeep: BASE_DENSITY,
      outerKeepBase: BASE_DENSITY,
      outerKeepDecayPerRing: RING_DECAY,
      ringKm: RING_KM,
      discLimitOfRadius: DISC_LIMIT,
      discRadiusKm: Math.round(radiusKm * 1000) / 1000,
      waterLevelM,
      waterMarginM: WATER_MARGIN_M,
      maxNodataShare: MAX_NODATA_SHARE,
      jitterBlocks: params.jitterBlocks,
      heightMinM: params.heightMinM,
      heightMaxM: params.heightMaxM,
      heightJitter: params.heightJitter,
      broadleafShare: params.broadleafShare,
      darken: params.darken,
    },
    forest,
    limits: { maxTrees: MAX_TREES, maxBinBytes: MAX_BIN_BYTES },
    bin: { file: 'duluth-trees.bin', bytes: bin.length, sha256: sha256(bin) },
    inputs,
    inputHash: sha256(inputs.map((i) => `${i.path} ${i.sha256}\n`).join('')),
    code,
    licence: LICENCE,
    note: 'Simulated tree cover: each tree stands for a patch of forest, placed from the photo greenness. It is not a survey of real trees.',
  };

  mkdirSync(terrainDir, { recursive: true });
  writeFileSync(join(terrainDir, 'duluth-trees.bin'), bin);
  writeFileSync(join(terrainDir, 'duluth-trees.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(`wrote public/terrain/duluth-trees.bin  ${trees.length} trees (inner ${innerPlaced.trees.length}, outer ${outerPlaced.trees.length}; types ${byType.join('/')})  ${bin.length} bytes (${(bin.length / 1024).toFixed(0)} kB), sha256 ${meta.bin.sha256}`);
  console.log(`threshold ${params.greenMin}; forest share of land blocks ${(forest.forestShare * 100).toFixed(1)}% (inner ${(forest.innerForestShare * 100).toFixed(1)}%, outer ${(forest.outerForestShare * 100).toFixed(1)}%)`);
  console.log(`raw inputs: ${raws.map((r) => `${r.name}.png ${r.bytes.length} bytes`).join(', ')}`);
}

main(parseArgs(process.argv.slice(2))).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
