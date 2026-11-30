#!/usr/bin/env node
// @manipulation build-imagery
//   in:     the baked elevation sidecars public/terrain/duluth.json and duluth-outer.json (zoom, originPx, width, height; parsed with the page's own
//           TerrainJsonSchema and OuterTerrainJsonSchema, scripts/lib/bake-gate.mjs), and one USGS NAIPPlus ImageServer exportImage response per crop (public domain)
//   out:    public/terrain/duluth-photo.jpg + duluth-photo.json (inner) and duluth-outer-photo.jpg + duluth-outer-photo.json (outer); each sidecar is parsed
//           with the page's own PhotoJsonSchema before either photo is written, and nothing is written if the page could not read it
//   effect: preserves (the JPEG files ARE the bytes the server sent: no decode, no re-encode, no filter; the JSON records their sha256)
// @pocTriage: not a throwaway. This is the committed, deterministic imagery bake, wired as `npm run build:imagery` in package.json; nothing further to promote.
//
// Bakes the aerial photo that the map drapes over the land. For each elevation crop it computes the
// Web Mercator (EPSG:3857) bounding box of the crop from the crop's own zoom, originPx, width and height,
// so the photo's pixel grid lines up exactly with the elevation grid, and asks the server for that box.
//
//   inner photo: 2 x the inner elevation grid (875 x 745 -> 1750 x 1490 px, about 26 m per pixel)
//   outer photo: 1024 x 1024 px over the outer square
//
// DETERMINISM. There is no clock and no randomness here; the date is the required `--date` argument.
// The output is the fetched bytes. The service's mosaic can change without notice, so if a photo file
// already exists and the newly fetched bytes hash differently, the script STOPS before writing anything
// unless `--update` is passed: a silent change of the imagery is not allowed. When the bytes are
// identical, the existing sidecar (with its original `capturedOn`) is left untouched.
//
// BUDGET. The inner JPEG may be at most MAX_INNER_BYTES and the outer at most MAX_OUTER_BYTES. If one
// is over, lower `--quality`, never the pixel size. The script refuses to write an over-budget file.
//
//   node scripts/build-imagery.mjs --date YYYY-MM-DD [--quality 80] [--update]
//
// Known limits of the source (handled when the photo is painted, see src/scene/shade.ts): open water has
// flight-line seams and black no-data blocks, so the map paints water from the elevation data and uses
// the photo on land only; there is a faint tone seam between flight strips on land.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { OuterTerrainJsonSchema, PhotoJsonSchema, TerrainJsonSchema } from './lib/page-schemas.mjs';

const SERVICE = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';
const SOURCE_NAME = 'USGS NAIPPlus ImageServer';
const LICENCE = 'Public domain (USGS NAIP)';
const ATTRIBUTION = 'Aerial imagery: USGS National Agriculture Imagery Program (NAIP), public domain.';
const USER_AGENT = 'duluth-temp-map/0.1 (static demo)';

const TILE = 256;
/** Web Mercator world circumference in metres (EPSG:3857): 2 pi x 6378137. */
const WORLD_M = 2 * Math.PI * 6378137;

/** Pixel size of the inner photo, in elevation pixels: the photo is this many times finer than the grid. */
const INNER_SCALE = 2;
const OUTER_PHOTO_PX = 1024;

const MAX_INNER_BYTES = 900_000;
const MAX_OUTER_BYTES = 350_000;
const DEFAULT_QUALITY = 80;

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'public', 'terrain');

function parseArgs(argv) {
  const flag = (name) => argv.indexOf(name);
  const i = flag('--date');
  const date = i === -1 ? undefined : argv[i + 1];
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('--date YYYY-MM-DD is required (this script never reads the clock). Example: npm run build:imagery -- --date 2026-11-28');
  }
  const q = flag('--quality');
  const quality = q === -1 ? DEFAULT_QUALITY : Number(argv[q + 1]);
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) throw new Error(`--quality must be an integer from 1 to 100, got ${argv[q + 1]}`);
  return { date, quality, update: flag('--update') !== -1 };
}

/** The 3857 bounding box of the elevation crop described by a baked sidecar. y grows northward in 3857, southward in pixels. */
function cropBbox(meta) {
  const res = WORLD_M / (TILE * 2 ** meta.zoom);
  const xmin = -WORLD_M / 2 + meta.originPx.x * res;
  const ymax = WORLD_M / 2 - meta.originPx.y * res;
  const xmax = xmin + meta.width * res;
  const ymin = ymax - meta.height * res;
  const r = (v) => Number(v.toFixed(4)); // 0.1 mm: a stable URL and sidecar
  return { xmin: r(xmin), ymin: r(ymin), xmax: r(xmax), ymax: r(ymax) };
}

function requestUrl(bbox, width, height, quality) {
  const q = new URLSearchParams({
    bbox: `${bbox.xmin},${bbox.ymin},${bbox.xmax},${bbox.ymax}`,
    bboxSR: '3857',
    imageSR: '3857',
    size: `${width},${height}`,
    format: 'jpg',
    compressionQuality: String(quality),
    f: 'image',
  });
  // URLSearchParams escapes the commas; the service reads them either way, but keep the readable form.
  return `${SERVICE}?${q.toString().replaceAll('%2C', ',')}`;
}

/** Width and height from the first SOF marker of a JPEG, or null if the bytes are not a JPEG. */
function jpegSize(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let p = 2;
  while (p + 9 < bytes.length) {
    if (bytes[p] !== 0xff) return null;
    const marker = bytes[p + 1];
    if (marker === 0xff) {
      p += 1;
      continue;
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: bytes.readUInt16BE(p + 5), width: bytes.readUInt16BE(p + 7) };
    p += 2 + bytes.readUInt16BE(p + 2);
  }
  return null;
}

async function fetchImage(url, width, height) {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const size = jpegSize(bytes);
      // ArcGIS answers some errors with HTTP 200 and a JSON or HTML body: insist on a JPEG of the size asked for.
      if (!size) throw new Error(`the response is not a JPEG (${res.headers.get('content-type')}, ${bytes.length} bytes): ${bytes.subarray(0, 200).toString('utf8')}`);
      if (size.width !== width || size.height !== height) throw new Error(`the JPEG is ${size.width}x${size.height}, asked for ${width}x${height}`);
      return bytes;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw new Error(`imagery request ${url} failed: ${lastErr?.message ?? lastErr}`);
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Plan one photo: read its elevation sidecar, fetch the image, check the budget. Writes nothing. */
async function plan({ name, sidecar, schema, width, height, maxBytes, quality }) {
  // The page's own terrain schema (the outer pair has its own): a renamed or missing field stops the bake before any request is sent.
  const grid = parseTerrainSidecar(schema, readFileSync(join(outDir, sidecar), 'utf8'), `public/terrain/${sidecar}`);
  const bbox = cropBbox(grid);
  const w = width(grid);
  const h = height(grid);
  const url = requestUrl(bbox, w, h, quality);
  console.log(`${name}: ${w} x ${h} px over the ${sidecar} crop (zoom ${grid.zoom}, originPx ${grid.originPx.x},${grid.originPx.y}, ${grid.width} x ${grid.height})`);
  const bytes = await fetchImage(url, w, h);
  if (bytes.length > maxBytes) {
    throw new Error(`${name}.jpg is ${bytes.length} bytes, over its budget of ${maxBytes}. Lower --quality (now ${quality}); do not shrink the pixel size.`);
  }
  return {
    name,
    bytes,
    jpgPath: join(outDir, `${name}.jpg`),
    jsonPath: join(outDir, `${name}.json`),
    sidecarFields: {
      source: SOURCE_NAME,
      requestUrl: url,
      width: w,
      height: h,
      bboxSR: 3857,
      bbox,
      // The elevation grid this photo was cut to match; the page checks it against the terrain it loaded.
      grid: { zoom: grid.zoom, originPx: grid.originPx, width: grid.width, height: grid.height },
      sha256: sha256(bytes),
      bytes: bytes.length,
    },
  };
}

const args = parseArgs(process.argv.slice(2));
const planned = [
  await plan({
    name: 'duluth-photo',
    sidecar: 'duluth.json',
    schema: TerrainJsonSchema,
    width: (g) => g.width * INNER_SCALE,
    height: (g) => g.height * INNER_SCALE,
    maxBytes: MAX_INNER_BYTES,
    quality: args.quality,
  }),
  await plan({
    name: 'duluth-outer-photo',
    sidecar: 'duluth-outer.json',
    schema: OuterTerrainJsonSchema,
    width: () => OUTER_PHOTO_PX,
    height: () => OUTER_PHOTO_PX,
    maxBytes: MAX_OUTER_BYTES,
    quality: args.quality,
  }),
];

// Refuse a silent change: decide for both photos before writing either.
const changed = planned.filter((p) => existsSync(p.jpgPath) && sha256(readFileSync(p.jpgPath)) !== p.sidecarFields.sha256);
if (changed.length > 0 && !args.update) {
  for (const p of changed) {
    console.error(`STOP: ${p.name}.jpg already exists and the service now returns different bytes (new sha256 ${p.sidecarFields.sha256}, ${p.bytes.length} bytes).`);
  }
  console.error('The imagery mosaic changed. Nothing was written. Review the change, then run again with --update to accept it.');
  process.exit(1);
}

// The page's own schema parses each sidecar about to be written, for both photos, before either file changes.
const toWrite = [];
for (const p of planned) {
  const same = existsSync(p.jpgPath) && existsSync(p.jsonPath) && sha256(readFileSync(p.jpgPath)) === p.sidecarFields.sha256;
  if (same) {
    console.log(`${p.name}: bytes identical to the committed file (sha256 ${p.sidecarFields.sha256}); files left as they are, capturedOn unchanged`);
    continue;
  }
  const meta = {
    ...p.sidecarFields,
    quality: args.quality,
    capturedOn: args.date,
    licence: LICENCE,
    attribution: ATTRIBUTION,
  };
  const metaText = JSON.stringify(meta, null, 2) + '\n';
  assertPageCanRead(PhotoJsonSchema, metaText, `public/terrain/${p.name}.json`);
  toWrite.push({ p, metaText });
}

mkdirSync(outDir, { recursive: true });
for (const { p, metaText } of toWrite) {
  writeFileSync(p.jpgPath, p.bytes);
  writeFileSync(p.jsonPath, metaText);
  console.log(
    `wrote public/terrain/${p.name}.jpg  ${p.sidecarFields.width} x ${p.sidecarFields.height} px  ${p.bytes.length} bytes (${(p.bytes.length / 1024).toFixed(0)} kB), quality ${args.quality}, sha256 ${p.sidecarFields.sha256}`,
  );
}
