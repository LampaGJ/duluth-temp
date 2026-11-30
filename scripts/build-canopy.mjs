#!/usr/bin/env node
// @manipulation build-canopy
//   in:     the baked elevation grids public/terrain/duluth.png + .json (inner) and duluth-outer.png + .json (outer), and USGS 3DEP lidar
//           (public domain) read as Entwine Point Tiles (EPT) from the public usgs-lidar-public bucket through PDAL, plus the public
//           footprint index of those lidar resources (hobuinc/usgs-lidar resources.geojson)
//           (each elevation sidecar is parsed with the page's own TerrainJsonSchema or OuterTerrainJsonSchema, scripts/lib/bake-gate.mjs)
//   out:    data/raw/canopy-inner.png + data/raw/canopy-outer.png (8-bit RGB, one pixel per elevation cell: R = canopy cover x 255,
//           G = mean canopy height x 4 in metres, B = 255 where the cell has a lidar answer else 0) and data/raw/canopy-inputs.json
//           (checked against CanopyInputsSchema, scripts/lib/inputs-manifest.mjs, before any file is written; its two chunk lists are sorted in code-unit order, scripts/lib/order.mjs)
//   effect: reduces (millions of lidar points to one cover value and one height per elevation cell; this step is a CAPTURE from an
//           external service plus a declared reduction: the points are thinned by the EPT octree depth limit, then counted per cell)
// @pocTriage: not a throwaway. This is the committed, deterministic lidar canopy bake, wired as `npm run build:canopy` in package.json; nothing further to promote.
//
// Bakes the canopy rasters that scripts/build-canopy-map.mjs turns into the canopy maps the page draws forest and simulated trees from
// (src/scene/treePlacement.ts), so trees stand where the lidar says there is canopy.
// Each raster is aligned EXACTLY to an elevation grid: its Web Mercator (EPSG:3857) box is computed from the grid's zoom, originPx,
// width and height the way scripts/build-imagery.mjs does, and one cell is one elevation pixel.
//
//   inner: 875 x 745 cells of about 76.4 m Mercator (about 52 m on the ground)
//   outer: 657 x 657 cells of about 306 m Mercator (about 210 m on the ground), only where trees can stand: more than the inner
//          rectangle's edge out, within 0.88 R of the centre (chunks wholly outside that are not requested, and their cells say "no answer")
//
// PER CHUNK AND LIDAR RESOURCE (chunks are squares of whole cells so memory stays bounded; a resource is asked only for chunks its
// footprint meets), two PDAL steps, kept apart because a PDAL pipeline runs only one writer:
//   A  readers.ept  (chunk bounds + a margin for ground, a coarse `resolution` so only a thinned sample is downloaded)
//      -> filters.stats (counts the points read) -> filters.range (drop noise classes 7 and 18)
//      -> filters.hag_delaunay (height above ground from the cloud's own class-2 points) -> filters.range (first returns only)
//      -> writers.las (a scratch file)
//   B  three times readers.las -> writers.gdal on the fixed grid (origin, width, height, resolution; window_size 0; radius half a cell,
//      so a point lands in at most one cell): (1) COUNT of first returns, (2) COUNT of first returns 3 to 60 m above ground,
//      (3) MEAN height above ground of those canopy returns.
// The counts of the chunks and of overlapping resources are summed in Node (the mean heights are summed as count x mean).
//   cover   = canopy first returns / all first returns
//   height  = mean canopy height, clamped 0 to 60 m
//   answer  = at least 3 first returns in the cell (fewer is "no lidar answer")
// Water cells (elevation at or below the lake level + 1 m) are forced to cover 0 and height 0.
//
// DETERMINISM. No clock, no Math.random. The capture date is the required `--date` argument. The lidar archive can be reprocessed
// without notice, so if a canopy PNG already exists and the newly baked bytes differ, the script STOPS before writing anything
// unless `--update` is passed. When the bytes are identical, the existing manifest (with its original `capturedOn`) is left alone.
// Scratch files go under the OS temp dir and are removed at the end.
//
// The clock is read only for the progress heartbeat and the elapsed-seconds log lines, never for the data or the manifest.
//
// PROGRESS. The run takes minutes. One line per finished chunk is printed, and reports/.progress/build-canopy.json (latest) and
// .jsonl (history) carry {ts, job, done, total, pct, elapsed_s} after each chunk, so the run can be polled without reading the log.
//
//   node scripts/build-canopy.mjs --date YYYY-MM-DD [--update]
//   options: --inner-res 25  --outer-res 80   (EPT resolution limits, Mercator metres; recorded in canopy-inputs.json)
//            --inner-chunk 128  --outer-chunk 64  (cells a side)   --concurrency 8
//            --probe N   (dry run: only the first N chunks of each grid, nothing is written)
//
// Needs the `pdal` command-line tool on PATH at bake time only. The page and `npm test` never need it or the network.
//
// MANUAL ONLY. The data updater (scripts/update.mjs) never runs this on a schedule: the lidar archive can be reprocessed, the read is hundreds of megabytes through
// an external tool, and a re-run may not give the same bytes. Its registry entry `canopy-lidar` carries the reason, the command and what to check afterwards; the
// updater runs it only for `--only canopy-lidar --force`. Its two foreign reads (the footprint index and the PDAL statistics) are parsed with strict schemas in
// scripts/lib/canopy-reads.mjs.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { parseTerrainSidecar } from './lib/bake-gate.mjs';
import { parseFootprintIndex, parsePointCount } from './lib/canopy-reads.mjs';
import { serialiseCanopyInputs } from './lib/inputs-manifest.mjs';
import { byChunk } from './lib/order.mjs';
import { OuterTerrainJsonSchema, TerrainJsonSchema } from './lib/page-schemas.mjs';
import {
  CANOPY_MAX_HEIGHT_M,
  CANOPY_MIN_HEIGHT_M,
  MIN_FIRST_RETURNS,
  cellFromCounts,
  chunkBox,
  encodeCanopyPixel,
  mercatorBox,
  mercatorToLonLat,
  planChunks,
  rectIntersectsRing,
} from './lib/canopy.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';

const run = promisify(execFile);

const LICENCE = 'USGS 3DEP lidar, public domain';
const USER_AGENT = 'duluth-temp-map/0.1 (static demo)';
const EPT_BASE = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public';
const FOOTPRINTS_URL = 'https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson';
/** The lidar resources that meet the map and its outer disc (footprint names in the index above). */
const RESOURCES = ['MN_FullState', 'WI_12County_10_B22', 'WI_12County_11_B22', 'WI_12County_12_B22', 'USGS_LPC_WI_Bayfield_2016', 'USGS_LPC_WI_Washburn_2016'];

/** Water cells: at or below the lake level + this, metres. Same margin as the tree bake. */
const WATER_MARGIN_M = 1;
/** The outer disc's canopy limit, share of the radius: chunks wholly beyond it are not requested and their cells say "no answer". */
const DISC_LIMIT = 0.88;
/** Extra Mercator metres read around each chunk so the ground surface under its edge cells has neighbours. */
const MARGIN_M = { inner: 600, outer: 1500 };
const ATTEMPTS = 3;

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const terrainDir = join(root, 'public', 'terrain');
const rawDir = join(root, 'data', 'raw');
const progressDir = join(root, 'reports', '.progress');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const rel = (path) => path.slice(root.length + 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('--date YYYY-MM-DD is required (this script never reads the clock). Example: npm run build:canopy -- --date 2026-11-28');
  }
  const positive = (v) => Number.isFinite(v) && v > 0;
  return {
    date,
    update: argv.includes('--update'),
    probe: number('--probe', 0, (v) => Number.isInteger(v) && v >= 0),
    concurrency: number('--concurrency', 8, (v) => Number.isInteger(v) && v >= 1 && v <= 12),
    innerRes: number('--inner-res', 25, positive),
    outerRes: number('--outer-res', 80, positive),
    innerChunk: number('--inner-chunk', 128, (v) => Number.isInteger(v) && v >= 8),
    outerChunk: number('--outer-chunk', 64, (v) => Number.isInteger(v) && v >= 4),
  };
}

// ---- the elevation grids ------------------------------------------------------------------------

/** A baked Terrarium grid: its sidecar, sha256 and the raw metres (no water clamp). */
function readElevation(name) {
  const metaPath = join(terrainDir, `${name}.json`);
  const pngPath = join(terrainDir, `${name}.png`);
  // The page's own terrain schema (the outer pair has its own); the sidecar's PNG hash is read beside it.
  const meta = parseTerrainSidecar(name === 'duluth-outer' ? OuterTerrainJsonSchema : TerrainJsonSchema, readFileSync(metaPath, 'utf8'), rel(metaPath));
  const bytes = readFileSync(pngPath);
  if (sha256(bytes) !== meta.outputSha256) throw new Error(`${rel(pngPath)} does not match the outputSha256 in its sidecar`);
  const png = PNG.sync.read(bytes);
  if (png.width !== meta.width || png.height !== meta.height) throw new Error(`${rel(pngPath)} is ${png.width}x${png.height}, its sidecar says ${meta.width}x${meta.height}`);
  const heights = new Float32Array(png.width * png.height);
  for (let p = 0; p < heights.length; p++) heights[p] = terrariumMetres(png.data[p * 4], png.data[p * 4 + 1], png.data[p * 4 + 2]);
  return { name, meta, heights, pngPath, bytes };
}

// ---- lidar resources ------------------------------------------------------------------------------

async function loadFootprints(scratch) {
  const path = join(scratch, 'resources.geojson');
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(FOOTPRINTS_URL, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      writeFileSync(path, bytes);
      // Parsed at the boundary with a strict schema (scripts/lib/canopy-reads.mjs): a changed index stops the run with a plain message.
      const resources = parseFootprintIndex(bytes.toString('utf8'), RESOURCES).map(({ name, rings }) => ({ name, url: `${EPT_BASE}/${name}/ept.json`, rings }));
      return { resources, sha256: sha256(bytes), bytes: bytes.length };
    } catch (err) {
      lastErr = err;
      await sleep(500 * attempt);
    }
  }
  throw new Error(`the lidar footprint index ${FOOTPRINTS_URL} could not be read: ${lastErr?.message ?? lastErr}`);
}

/** The resources whose footprint meets a Mercator rectangle (lon/lat footprints, so the rectangle is converted). */
function resourcesFor(resources, rect) {
  const a = mercatorToLonLat(rect.xmin, rect.ymin);
  const b = mercatorToLonLat(rect.xmax, rect.ymax);
  const lonLat = { xmin: a.lon, ymin: a.lat, xmax: b.lon, ymax: b.lat };
  return resources.filter((r) => r.rings.some((ring) => rectIntersectsRing(lonLat, ring)));
}

// ---- PDAL pipelines -------------------------------------------------------------------------------

const RANGE_NOISE = 'Classification![7:7],Classification![18:18]';
const RANGE_FIRST = 'ReturnNumber[1:1]';
const CANOPY_WHERE = `HeightAboveGround >= ${CANOPY_MIN_HEIGHT_M} && HeightAboveGround <= ${CANOPY_MAX_HEIGHT_M}`;

/** Step A: the thinned lidar of a chunk (plus margin), cleaned, with height above ground, first returns only, to a scratch LAS. */
function pipelineA({ eptUrl, bounds, resolution, lasPath }) {
  const b = `([${bounds.xmin},${bounds.xmax}],[${bounds.ymin},${bounds.ymax}])`;
  return {
    pipeline: [
      { type: 'readers.ept', filename: eptUrl, bounds: b, resolution, requests: 8, tag: 'ept' },
      { type: 'filters.stats', dimensions: 'Z', tag: 'stats' },
      { type: 'filters.range', limits: RANGE_NOISE, tag: 'denoise' },
      { type: 'filters.hag_delaunay', tag: 'hag' },
      { type: 'filters.range', limits: RANGE_FIRST, tag: 'first' },
      {
        type: 'writers.las',
        filename: lasPath,
        extra_dims: 'all',
        minor_version: 4,
        dataformat_id: 6,
        scale_x: 0.01,
        scale_y: 0.01,
        scale_z: 0.01,
        offset_x: 'auto',
        offset_y: 'auto',
        offset_z: 'auto',
        inputs: ['first'],
      },
    ],
  };
}

/**
 * Step B: one raster on the fixed grid from the scratch LAS. `origin` is the lower-left corner of the chunk in Mercator
 * metres, `cell` the elevation cell in Mercator metres, `where` limits the points, `dimension` and `outputType` pick the statistic.
 */
function pipelineB({ lasPath, outPath, origin, cell, w, h, outputType, dimension, where }) {
  const writer = {
    type: 'writers.gdal',
    filename: outPath,
    gdaldriver: 'ENVI',
    data_type: 'float',
    output_type: outputType,
    dimension,
    resolution: cell,
    radius: typeof cell === 'number' ? cell / 2 : '<cell / 2>',
    window_size: 0,
    nodata: 0,
    origin_x: origin.x,
    origin_y: origin.y,
    width: w,
    height: h,
  };
  if (where) writer.where = where;
  return { pipeline: [{ type: 'readers.las', filename: lasPath }, writer] };
}

/** Parse an ENVI .hdr (as PDAL's writers.gdal writes it) and the float32 raster beside it. */
function readEnvi(binPath, width, height) {
  const hdr = readFileSync(binPath.replace(/\.bin$/, '.hdr'), 'utf8');
  const field = (name) => new RegExp(`^${name}\\s*=\\s*(\\S+)`, 'm').exec(hdr)?.[1];
  if (Number(field('samples')) !== width || Number(field('lines')) !== height || field('data type') !== '4' || field('byte order') !== '0' || Number(field('bands')) !== 1) {
    throw new Error(`${binPath}: unexpected raster header (${width}x${height} float32 little-endian expected)`);
  }
  const bytes = readFileSync(binPath);
  if (bytes.length !== width * height * 4) throw new Error(`${binPath}: ${bytes.length} bytes, expected ${width * height * 4}`);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}

async function pdal(args) {
  return run('pdal', args, { maxBuffer: 64 * 1024 * 1024 });
}

/** Read one chunk of one resource: the three count rasters. Throws on any PDAL failure. */
async function readChunkResource({ resource, grid, chunk, resolution, margin, dir }) {
  const box = chunkBox(grid, chunk);
  const bounds = { xmin: box.xmin - margin, xmax: box.xmax + margin, ymin: box.ymin - margin, ymax: box.ymax + margin };
  const lasPath = join(dir, `${resource.name}.las`);
  const metaPath = join(dir, `${resource.name}.meta.json`);
  const aPath = join(dir, `${resource.name}-a.json`);
  writeFileSync(aPath, JSON.stringify(pipelineA({ eptUrl: resource.url, bounds, resolution, lasPath })));
  await pdal(['pipeline', aPath, '--metadata', metaPath]);
  // The statistic must be there: an answer without it is an error, never zero points (scripts/lib/canopy-reads.mjs).
  const pointsRead = parsePointCount(readJson(metaPath));
  const outs = {};
  const jobs = [
    ['first', { outputType: 'count', dimension: 'Z' }],
    ['canopy', { outputType: 'count', dimension: 'Z', where: CANOPY_WHERE }],
    ['meanH', { outputType: 'mean', dimension: 'HeightAboveGround', where: CANOPY_WHERE }],
  ];
  for (const [key, opts] of jobs) {
    const outPath = join(dir, `${resource.name}-${key}.bin`);
    const bPath = join(dir, `${resource.name}-b-${key}.json`);
    writeFileSync(bPath, JSON.stringify(pipelineB({ lasPath, outPath, origin: { x: box.xmin, y: box.ymin }, cell: grid.res, w: chunk.w, h: chunk.h, ...opts })));
    await pdal(['pipeline', bPath]);
    outs[key] = readEnvi(outPath, chunk.w, chunk.h);
  }
  return { pointsRead, ...outs };
}

// ---- progress -----------------------------------------------------------------------------------------

function makeProgress(total, startMs) {
  mkdirSync(progressDir, { recursive: true });
  const latest = join(progressDir, 'build-canopy.json');
  const history = join(progressDir, 'build-canopy.jsonl');
  writeFileSync(history, '');
  return (done) => {
    // eslint-disable-next-line no-restricted-properties -- heartbeat progress file only (run timing), never baked data
    const elapsed = (Date.now() - startMs) / 1000;
    // eslint-disable-next-line no-restricted-syntax -- heartbeat progress file only (timestamp), never baked data
    const line = { ts: new Date().toISOString(), job: 'build-canopy', done, total, pct: Math.round((done / Math.max(1, total)) * 1000) / 10, elapsed_s: Math.round(elapsed) };
    writeFileSync(latest, JSON.stringify(line) + '\n');
    appendFileSync(history, JSON.stringify(line) + '\n');
    return line;
  };
}

// ---- the grids ------------------------------------------------------------------------------------------

async function pool(items, concurrency, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  });
  await Promise.all(lanes);
}

async function main(args) {
  // eslint-disable-next-line no-restricted-properties -- start time for the heartbeat and the closing log line only, never baked data
  const startMs = Date.now();
  const pdalVersion = (await pdal(['--version'])).stdout.split('\n').find((l) => l.startsWith('pdal ')) ?? 'pdal (unknown version)';
  const scratch = mkdtempSync(join(tmpdir(), 'duluth-canopy-'));
  try {
    const innerEl = readElevation('duluth');
    const outerEl = readElevation('duluth-outer');
    const waterLimit = innerEl.meta.waterLevelM + WATER_MARGIN_M;
    if (typeof innerEl.meta.waterLevelM !== 'number') throw new Error('the inner elevation sidecar has no waterLevelM');
    const footprints = await loadFootprints(scratch);
    console.log(`${pdalVersion}; ${footprints.resources.length} lidar resources; scratch ${scratch}`);

    const innerBox = mercatorBox(innerEl.meta);
    const outerBox = mercatorBox(outerEl.meta);
    const innerCentre = { x: (innerBox.xmin + innerBox.xmax) / 2, y: (innerBox.ymin + innerBox.ymax) / 2 };
    const discR = DISC_LIMIT * outerEl.meta.discRadiusInnerWidths * (innerBox.xmax - innerBox.xmin);

    const grids = [
      { name: 'inner', el: innerEl, box: innerBox, resolution: args.innerRes, chunkCells: args.innerChunk, margin: MARGIN_M.inner, keep: () => true },
      {
        name: 'outer',
        el: outerEl,
        box: outerBox,
        resolution: args.outerRes,
        chunkCells: args.outerChunk,
        margin: MARGIN_M.outer,
        // Only chunks that can hold a tree: not wholly inside the inner rectangle, and within the disc limit (plus two cells for a block's reach).
        keep: (r) => {
          const inside = r.xmin >= innerBox.xmin && r.xmax <= innerBox.xmax && r.ymin >= innerBox.ymin && r.ymax <= innerBox.ymax;
          if (inside) return false;
          const nx = Math.min(Math.max(innerCentre.x, r.xmin), r.xmax);
          const ny = Math.min(Math.max(innerCentre.y, r.ymin), r.ymax);
          return Math.hypot(nx - innerCentre.x, ny - innerCentre.y) <= discR + 2 * outerBox.res;
        },
      },
    ];

    // Plan every chunk first, so the progress total is known.
    for (const g of grids) {
      const all = planChunks(g.el.meta.width, g.el.meta.height, g.chunkCells);
      g.planned = all.length;
      let chosen = all.filter((c) => g.keep(chunkBox(g.box, c)));
      if (args.probe > 0) chosen = chosen.slice(0, args.probe);
      g.chunks = chosen.map((c) => ({ ...c, resources: resourcesFor(footprints.resources, expand(chunkBox(g.box, c), g.margin)) }));
      g.first = new Float64Array(g.el.meta.width * g.el.meta.height);
      g.canopy = new Float64Array(g.first.length);
      g.hsum = new Float64Array(g.first.length);
    }
    const total = grids.reduce((n, g) => n + g.chunks.length, 0);
    const beat = makeProgress(total, startMs);
    beat(0);
    console.log(`${total} chunks to read (inner ${grids[0].chunks.length} of ${grids[0].planned}, outer ${grids[1].chunks.length} of ${grids[1].planned})`);

    let done = 0;
    let pointsRead = 0;
    const failures = [];
    /** Chunks whose lidar holds no ground-classified point (open lake): not an error, the cells stay without an answer. */
    const noGround = [];
    const usedResources = new Set();
    for (const g of grids) {
      g.chunksWithData = 0;
      await pool(g.chunks, args.concurrency, async (chunk, index) => {
        const dir = join(scratch, `${g.name}-${chunk.x0}-${chunk.y0}`);
        mkdirSync(dir, { recursive: true });
        let chunkPoints = 0;
        for (const resource of chunk.resources) {
          let result;
          let lastErr;
          let ground = true;
          for (let attempt = 1; attempt <= ATTEMPTS && !result && ground; attempt++) {
            try {
              result = await readChunkResource({ resource, grid: g.box, chunk, resolution: g.resolution, margin: g.margin, dir });
            } catch (err) {
              lastErr = err;
              // filters.hag_delaunay refuses a cloud with no class-2 points: that is open water, and asking again changes nothing.
              if (/does not have any points classified as ground/.test(String(err?.stderr || err?.message || err))) ground = false;
              else await sleep(1000 * attempt);
            }
          }
          if (!ground) {
            noGround.push({ grid: g.name, chunk: { x0: chunk.x0, y0: chunk.y0, w: chunk.w, h: chunk.h }, resource: resource.name });
            console.log(`  no ground-classified points in ${g.name} chunk (${chunk.x0},${chunk.y0}) ${resource.name}: left without an answer`);
            continue;
          }
          if (!result) {
            const text = String(lastErr?.stderr || lastErr?.message || lastErr)
              .trim()
              .split('\n')
              .slice(-3)
              .join(' | ')
              .slice(0, 300);
            failures.push({ grid: g.name, chunk: { x0: chunk.x0, y0: chunk.y0, w: chunk.w, h: chunk.h }, resource: resource.name, error: text });
            console.error(`  FAILED ${g.name} chunk (${chunk.x0},${chunk.y0}) ${resource.name}: ${text}`);
            continue;
          }
          usedResources.add(resource.name);
          pointsRead += result.pointsRead;
          chunkPoints += result.pointsRead;
          for (let j = 0; j < chunk.h; j++) {
            for (let i = 0; i < chunk.w; i++) {
              const k = j * chunk.w + i;
              const at = (chunk.y0 + j) * g.el.meta.width + chunk.x0 + i;
              const first = Math.round(result.first[k]);
              const canopy = Math.round(result.canopy[k]);
              g.first[at] += first;
              g.canopy[at] += canopy;
              g.hsum[at] += result.meanH[k] * canopy;
            }
          }
        }
        if (chunkPoints > 0) g.chunksWithData++;
        rmSync(dir, { recursive: true, force: true });
        done++;
        const line = beat(done);
        console.log(
          `[${done}/${total}] ${g.name} chunk ${index + 1}/${g.chunks.length} (${chunk.x0},${chunk.y0}) ${chunk.resources.map((r) => r.name).join('+') || 'no lidar here'}: ${chunkPoints} points, ${line.elapsed_s} s`,
        );
      });
    }

    // ---- reduce to cells and write the PNGs ----------------------------------------------------------------
    const outputs = [];
    for (const g of grids) {
      const { width, height } = g.el.meta;
      const png = new PNG({ width, height, colorType: 2, inputColorType: 6, inputHasAlpha: true });
      let landCells = 0;
      let answeredLand = 0;
      let coverSum = 0;
      let heightSum = 0;
      let canopyLand = 0;
      for (let at = 0; at < width * height; at++) {
        const cell = cellFromCounts({ firstCount: g.first[at], canopyCount: g.canopy[at], heightSumM: g.hsum[at] });
        const water = g.el.heights[at] <= waterLimit;
        if (water) {
          cell.cover = 0;
          cell.heightM = 0;
        }
        const [r, gg, b] = encodeCanopyPixel(cell);
        png.data[at * 4] = r;
        png.data[at * 4 + 1] = gg;
        png.data[at * 4 + 2] = b;
        png.data[at * 4 + 3] = 255;
        if (!inScope(g, at, { innerBox, innerCentre, discR }) || water) continue;
        landCells++;
        if (cell.covered) {
          answeredLand++;
          coverSum += cell.cover;
          if (cell.cover > 0) {
            heightSum += cell.heightM * cell.cover;
            canopyLand += cell.cover;
          }
        }
      }
      const bytes = PNG.sync.write(png, { colorType: 2, inputColorType: 6, bitDepth: 8 });
      const file = g.name === 'inner' ? 'canopy-inner.png' : 'canopy-outer.png';
      const share = (a, b) => (b === 0 ? 0 : Math.round((a / b) * 10000) / 10000);
      outputs.push({
        g,
        file,
        path: join(rawDir, file),
        bytes,
        stats: {
          landCells,
          answeredLandCells: answeredLand,
          lidarAnswerShareOfLand: share(answeredLand, landCells),
          meanLandCover: share(coverSum, answeredLand),
          meanCanopyHeightM: Math.round((canopyLand > 0 ? heightSum / canopyLand : 0) * 100) / 100,
        },
      });
    }

    const failedLine =
      (failures.length === 0 ? 'no failed chunks' : `${failures.length} FAILED chunk reads (recorded in canopy-inputs.json)`) + `, ${noGround.length} chunk reads without ground points (open lake)`;
    for (const o of outputs) {
      console.log(
        `${o.file}: ${o.bytes.length} bytes; ${o.stats.landCells} land cells in scope, lidar answer for ${(o.stats.lidarAnswerShareOfLand * 100).toFixed(1)}%, mean land cover ${(o.stats.meanLandCover * 100).toFixed(1)}%, mean canopy height ${o.stats.meanCanopyHeightM} m`,
      );
    }
    // eslint-disable-next-line no-restricted-properties -- elapsed seconds in a log line only, never baked data
    console.log(`${pointsRead} points read; ${failedLine}; ${Math.round((Date.now() - startMs) / 1000)} s`);

    if (args.probe > 0) {
      console.log('--probe: dry run, nothing written');
      return;
    }

    // ---- determinism gate and manifest ------------------------------------------------------------------------
    const changed = outputs.filter((o) => existsSync(o.path) && sha256(readFileSync(o.path)) !== sha256(o.bytes));
    if (changed.length > 0 && !args.update) {
      for (const o of changed) console.error(`STOP: ${rel(o.path)} already exists and the lidar now bakes to different bytes (new sha256 ${sha256(o.bytes)}, ${o.bytes.length} bytes).`);
      console.error('The lidar or the pipeline changed. Nothing was written. Review the change, then run again with --update to accept it.');
      process.exit(1);
    }
    mkdirSync(rawDir, { recursive: true });
    const manifestPath = join(rawDir, 'canopy-inputs.json');
    const allSame = outputs.every((o) => existsSync(o.path) && sha256(readFileSync(o.path)) === sha256(o.bytes));
    if (allSame && existsSync(manifestPath) && failures.length === 0) {
      console.log('both canopy PNGs are byte-identical to the committed ones; nothing written');
      return;
    }
    const manifest = {
      source: 'USGS 3DEP lidar, read as Entwine Point Tiles (EPT) from the usgs-lidar-public bucket',
      licence: LICENCE,
      capturedOn: args.date,
      note: 'A capture from an external service plus a declared reduction: lidar points to a canopy cover share and a mean canopy height per elevation cell. The EPT resolution limit means only a thinned sample of the points is read.',
      pdal: pdalVersion,
      eptResources: [...usedResources].sort().map((name) => ({ name, url: `${EPT_BASE}/${name}/ept.json` })),
      footprintIndex: { url: FOOTPRINTS_URL, sha256: footprints.sha256, bytes: footprints.bytes, note: 'used only to decide which resources to ask for a chunk; not read at page time' },
      pipeline: {
        stepA: pipelineA({
          eptUrl: '<EPT_URL>',
          bounds: { xmin: '<xmin-margin>', xmax: '<xmax+margin>', ymin: '<ymin-margin>', ymax: '<ymax+margin>' },
          resolution: '<RESOLUTION>',
          lasPath: '<scratch.las>',
        }),
        stepB: [
          { name: 'first', pipeline: templateB('first.bin', { outputType: 'count', dimension: 'Z' }) },
          { name: 'canopy', pipeline: templateB('canopy.bin', { outputType: 'count', dimension: 'Z', where: CANOPY_WHERE }) },
          { name: 'meanH', pipeline: templateB('meanH.bin', { outputType: 'mean', dimension: 'HeightAboveGround', where: CANOPY_WHERE }) },
        ],
        note: 'writers.gdal origin_x/origin_y are the lower-left corner of the chunk in Web Mercator metres; resolution is the elevation cell in Mercator metres; radius is half a cell',
      },
      rules: {
        cover: 'canopy first returns / all first returns',
        canopyHeightAboveGroundM: [CANOPY_MIN_HEIGHT_M, CANOPY_MAX_HEIGHT_M],
        answer: `at least ${MIN_FIRST_RETURNS} first returns in the cell`,
        water: `cells at or below the lake level + ${WATER_MARGIN_M} m (${innerEl.meta.waterLevelM + WATER_MARGIN_M} m) are forced to cover 0 and height 0`,
        pixel: 'R = round(cover x 255); G = round(mean canopy height m x 4), clamped to 255; B = 255 with a lidar answer, else 0',
        noiseClassesDropped: [7, 18],
      },
      grids: outputs.map((o) => ({
        name: o.g.name === 'inner' ? 'canopy-inner' : 'canopy-outer',
        file: o.file,
        elevationGrid: { zoom: o.g.el.meta.zoom, originPx: o.g.el.meta.originPx, width: o.g.el.meta.width, height: o.g.el.meta.height },
        elevationSha256: sha256(o.g.el.bytes),
        bboxSR: 3857,
        bbox: { xmin: Number(o.g.box.xmin.toFixed(4)), ymin: Number(o.g.box.ymin.toFixed(4)), xmax: Number(o.g.box.xmax.toFixed(4)), ymax: Number(o.g.box.ymax.toFixed(4)) },
        cellMercatorM: o.g.box.res,
        eptResolutionM: o.g.resolution,
        chunkCells: o.g.chunkCells,
        chunks: { planned: o.g.planned, read: o.g.chunks.length, withLidar: o.g.chunksWithData },
        scope: o.g.name === 'inner' ? 'every cell' : `cells whose centre is outside the inner rectangle and within ${DISC_LIMIT} of the disc radius`,
        ...o.stats,
        bytes: o.bytes.length,
        sha256: sha256(o.bytes),
      })),
      totalPointsRead: pointsRead,
      chunkCount: total,
      // Code-unit order (scripts/lib/order.mjs): the same order on every machine and locale, as the manifest is pinned.
      noGroundChunks: noGround.sort(byChunk),
      failedChunks: failures.sort(byChunk),
    };
    // The manifest is checked against its schema before any file is written.
    const manifestText = serialiseCanopyInputs(manifest, 'data/raw/canopy-inputs.json');
    for (const o of outputs) writeFileSync(o.path, o.bytes);
    writeFileSync(manifestPath, manifestText);
    console.log(`wrote ${outputs.map((o) => rel(o.path)).join(', ')} and ${rel(manifestPath)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Step B with its per-chunk numbers left as placeholders, for the manifest. */
function templateB(out, opts) {
  return pipelineB({ lasPath: '<scratch.las>', outPath: `<${out}>`, origin: { x: '<chunk xmin>', y: '<chunk ymin>' }, cell: '<cell>', w: '<w>', h: '<h>', ...opts });
}

/** A rectangle grown by `m` on every side. */
function expand(r, m) {
  return { xmin: r.xmin - m, ymin: r.ymin - m, xmax: r.xmax + m, ymax: r.ymax + m };
}

/** Whether a cell counts in the statistics: every inner cell; outer cells outside the inner rectangle and within the disc limit. */
function inScope(g, at, { innerBox, innerCentre, discR }) {
  if (g.name === 'inner') return true;
  const { width } = g.el.meta;
  const x = g.box.xmin + ((at % width) + 0.5) * g.box.res;
  const y = g.box.ymax - (Math.floor(at / width) + 0.5) * g.box.res;
  if (x >= innerBox.xmin && x <= innerBox.xmax && y >= innerBox.ymin && y <= innerBox.ymax) return false;
  return Math.hypot(x - innerCentre.x, y - innerCentre.y) <= discR;
}

main(parseArgs(process.argv.slice(2))).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
