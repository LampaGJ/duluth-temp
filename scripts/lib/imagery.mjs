// The pure steps of scripts/build-imagery.mjs that decide WHAT it asks the NAIP image service for (issue #58, item migrate-heavy-sources): the Web Mercator box of
// each elevation crop, the size of each photo and the address of the request. They moved here unchanged so the updater's plan can list the addresses a manual run
// would fetch without running the bake. No clock, no network, no file access.

/** The USGS NAIPPlus image service the photo is read from. */
export const NAIP_SERVICE = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';

const TILE = 256;
/** Web Mercator world circumference in metres (EPSG:3857): 2 pi x 6378137. */
const WORLD_M = 2 * Math.PI * 6378137;

/** Pixel size of the inner photo, in elevation pixels: the photo is this many times finer than the grid. */
export const INNER_SCALE = 2;
/** The outer photo is this many pixels square. */
export const OUTER_PHOTO_PX = 1024;
/** The JPEG compression quality the committed photos were fetched with. */
export const DEFAULT_QUALITY = 80;

/** The 3857 bounding box of the elevation crop described by a baked sidecar. y grows northward in 3857, southward in pixels. */
export function cropBbox(meta) {
  const res = WORLD_M / (TILE * 2 ** meta.zoom);
  const xmin = -WORLD_M / 2 + meta.originPx.x * res;
  const ymax = WORLD_M / 2 - meta.originPx.y * res;
  const xmax = xmin + meta.width * res;
  const ymin = ymax - meta.height * res;
  const r = (v) => Number(v.toFixed(4)); // 0.1 mm: a stable URL and sidecar
  return { xmin: r(xmin), ymin: r(ymin), xmax: r(xmax), ymax: r(ymax) };
}

/** The exportImage address for a box, a size in pixels and a JPEG quality. */
export function requestUrl(bbox, width, height, quality) {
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
  return `${NAIP_SERVICE}?${q.toString().replaceAll('%2C', ',')}`;
}

/**
 * The two requests a run of the imagery bake makes, in its order: `[{ name, width, height, bbox, url }]` for the inner photo (twice the inner elevation grid) and the
 * outer photo (1024 pixels square). `grids` are the parsed elevation sidecars `{ inner, outer }`, each with zoom, originPx, width and height.
 */
export function imageryRequests({ inner, outer }, quality = DEFAULT_QUALITY) {
  const one = (name, grid, width, height) => {
    const bbox = cropBbox(grid);
    return { name, width, height, bbox, url: requestUrl(bbox, width, height, quality) };
  };
  return [one('duluth-photo', inner, inner.width * INNER_SCALE, inner.height * INNER_SCALE), one('duluth-outer-photo', outer, OUTER_PHOTO_PX, OUTER_PHOTO_PX)];
}
