// The pure steps of the terrain tile store (issue #58, item migrate-heavy-sources): the Web Mercator tile maths scripts/build-terrain.mjs used to hold
// inline, and the check of a pinned tile against its line in data/raw/terrain-tiles-inputs.json. The bake reads ONLY pinned tiles; the data updater's
// fetch engine writes them (scripts/lib/update/assemble.mjs, shape `store`). No clock, no network; the two readers are passed in, so a test needs no disk.
import { createHash } from 'node:crypto';
import { parseInputsManifest } from './inputs-manifest.mjs';

/** The tile edge in pixels, in every zoom. */
export const TILE_SIZE = 256;
/** The registry key of the source that fetches the tiles (scripts/lib/update/registry.mjs). */
export const TILE_SOURCE_KEY = 'elevation-terrarium';
/** The git-ignored folder of the tile files: `<store>/<z>/<x>/<y>.png`. */
export const TILE_STORE_DIR = 'data/cache/terrain-tiles';
/** The committed manifest: every tile's z/x/y, byte count and sha256. */
export const TILE_MANIFEST_PATH = 'data/raw/terrain-tiles-inputs.json';

/** Global Web-Mercator pixel at zoom z (fractional). */
export function lonLatToGlobalPx(lon, lat, z) {
  const n = TILE_SIZE * 2 ** z;
  const phi = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
  return { x, y };
}

export function globalPxToLonLat(x, y, z) {
  const n = TILE_SIZE * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lon, lat };
}

/** The global-pixel box `[x0, x1) x [y0, y1)` at `zoom` that holds a lon/lat rectangle (the inner crop: the map bounds). */
export function cropBox(bounds, zoom) {
  const nw = lonLatToGlobalPx(bounds.west, bounds.north, zoom);
  const se = lonLatToGlobalPx(bounds.east, bounds.south, zoom);
  return { x0: Math.floor(nw.x), y0: Math.floor(nw.y), x1: Math.ceil(se.x), y1: Math.ceil(se.y) };
}

/**
 * The outer crop: the square that bounds the disc, centred on the inner crop, at a coarser zoom. Web-Mercator pixels scale by 2 per zoom level and the
 * world frame is linear in them, so the half side is `radiusWidths` inner widths in every zoom. `inner` is `{ x0, y0, width, height }` at `zoom`.
 */
export function outerCropBox(inner, zoom, outerZoom, radiusWidths) {
  const scale = 2 ** (outerZoom - zoom);
  const cx = (inner.x0 + inner.width / 2) * scale;
  const cy = (inner.y0 + inner.height / 2) * scale;
  const half = radiusWidths * inner.width * scale;
  return { x0: Math.floor(cx - half), y0: Math.floor(cy - half), x1: Math.ceil(cx + half), y1: Math.ceil(cy + half) };
}

/** The tiles that cover a pixel crop at its zoom, ordered by x then y (so the list is ordered by z, x, y). */
export function tilesFor(crop, tileSize = TILE_SIZE) {
  const { zoom, originPx, width, height } = crop;
  const tx0 = Math.floor(originPx.x / tileSize);
  const ty0 = Math.floor(originPx.y / tileSize);
  const tx1 = Math.floor((originPx.x + width - 1) / tileSize);
  const ty1 = Math.floor((originPx.y + height - 1) / tileSize);
  const out = [];
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) out.push({ z: zoom, x, y });
  return out;
}

/** `z/x/y`: how the sidecars, the plan labels and the manifest name a tile. */
export const tileLabel = (t) => `${t.z}/${t.x}/${t.y}`;

/** The repository path of a pinned tile file. */
export const tilePath = (t, store = TILE_STORE_DIR) => `${store}/${t.z}/${t.x}/${t.y}.png`;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from the IHDR chunk of a PNG, or null when the bytes are not a PNG. */
export function pngSize(bytes) {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  // The first chunk is IHDR: length (4), the name (4), then width and height as big-endian 32-bit numbers.
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const byTile = (a, b) => a.z - b.z || a.x - b.x || a.y - b.y;

/** The canonical listing of a store: one `z/x/y sha256 bytes` line per tile in z, x, y order, whatever order the tiles come in. */
export function storeListing(tiles) {
  return [...tiles]
    .sort(byTile)
    .map((t) => `${tileLabel(t)} ${t.sha256} ${t.bytes}\n`)
    .join('');
}

/** The hash of a store: sha256 of its listing. */
export function storeSha256(tiles) {
  return createHash('sha256').update(storeListing(tiles)).digest('hex');
}

/** The command that fetches the tiles; the message of every failure to read them names it. */
export const FETCH_COMMAND = `node scripts/update.mjs --date YYYY-MM-DD --only ${TILE_SOURCE_KEY} --force --no-bake`;

/** The plain message of a store that is missing or does not match its manifest. */
export function storeProblem(detail) {
  return `the pinned terrain tiles are not usable: ${detail}. Fetch them through the updater (the tiles are a cache and can be fetched again): ${FETCH_COMMAND}`;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The bytes of every wanted tile, read from the pinned store and checked against the committed manifest: `Map` of `z/x/y` to bytes. `readText(path)`
 * and `readBytes(path)` return the file or null (the caller does the I/O). Throws the plain `storeProblem` message when the manifest or a tile file
 * is missing, a wanted tile is not listed, or a tile's size or sha256 differs from its manifest line (the upstream tile changed, or the file did).
 */
export function readPinnedTiles(wanted, { readText, readBytes }) {
  const text = readText(TILE_MANIFEST_PATH);
  if (text === null) throw new Error(storeProblem(`${TILE_MANIFEST_PATH} is missing`));
  const manifest = parseInputsManifest(text, TILE_MANIFEST_PATH, 'duluth-tile-store-inputs');
  const listed = new Map(manifest.tiles.map((t) => [tileLabel(t), t]));
  const out = new Map();
  for (const t of wanted) {
    const label = tileLabel(t);
    const entry = listed.get(label);
    if (!entry) throw new Error(storeProblem(`tile ${label} is not listed in ${TILE_MANIFEST_PATH}`));
    const bytes = readBytes(tilePath(t, manifest.store));
    if (bytes === null) throw new Error(storeProblem(`the file of tile ${label} (${tilePath(t, manifest.store)}) is missing`));
    const actual = sha256(bytes);
    if (bytes.length !== entry.bytes || actual !== entry.sha256)
      throw new Error(storeProblem(`tile ${label} has ${bytes.length} bytes and sha256 ${actual}, the manifest expected ${entry.bytes} bytes and sha256 ${entry.sha256}`));
    out.set(label, bytes);
  }
  return out;
}
