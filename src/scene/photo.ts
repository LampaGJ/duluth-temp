/**
 * The aerial photo draped on the land: loading, checking and decoding the baked JPEG
 * (scripts/build-imagery.mjs). The pixels are painted onto the terrain by `paintTerrain` (shade.ts).
 * A photo that cannot be used is never an error for the page: the caller warns once and the map keeps its plain colours.
 */

import { z } from 'zod';
import { GridSchema, type GridIdentity } from './gridSchema';
import type { PhotoPixels } from './shade';
import { assetUrl } from './terrain';

/**
 * The sidecar of a baked photo, parsed at the boundary.
 *
 * @displayName Baked aerial photo sidecar
 * @strategicPurpose The aerial photo is draped on the land pixel for pixel, so the sidecar must say which grid the JPEG was cut to match, and a photo for another grid or of another size is refused instead of being stretched onto the wrong ground.
 * @tacticalObjective Reads `public/terrain/duluth-photo.json` and `duluth-outer-photo.json`: the source and request URL, the pixel size, the Web Mercator box, the grid identity, the JPEG's sha256 and byte count, the capture date, the licence and the attribution.
 */
export const PhotoJsonSchema = z.object({
  source: z.string(),
  requestUrl: z.string(),
  width: z.int().positive(),
  height: z.int().positive(),
  bboxSR: z.literal(3857),
  bbox: z.object({ xmin: z.number(), ymin: z.number(), xmax: z.number(), ymax: z.number() }),
  /** The elevation grid the photo was cut to match. */
  grid: GridSchema,
  sha256: z.string(),
  bytes: z.int().positive(),
  capturedOn: z.string(),
  licence: z.string(),
  attribution: z.string(),
});

export type PhotoJson = z.infer<typeof PhotoJsonSchema>;

export interface PhotoData {
  meta: PhotoJson;
  pixels: PhotoPixels;
}

/** What the photo needs from the terrain it goes on. Declared once, in gridSchema.ts; re-exported here for the files that import it from the photo. */
export type { GridIdentity };

/** Null when the photo was cut for exactly this elevation grid; otherwise the first difference found. */
export function mismatchWithGrid(photo: PhotoJson, grid: GridIdentity): string | null {
  const g = photo.grid;
  if (g.zoom !== grid.zoom) return `photo is for zoom ${g.zoom}, terrain is zoom ${grid.zoom}`;
  if (g.originPx.x !== grid.originPx.x || g.originPx.y !== grid.originPx.y) {
    return `photo is for originPx ${g.originPx.x},${g.originPx.y}, terrain is ${grid.originPx.x},${grid.originPx.y}`;
  }
  if (g.width !== grid.width || g.height !== grid.height) return `photo is for a ${g.width}x${g.height} grid, terrain size is ${grid.width}x${grid.height}`;
  return null;
}

/** Whether a texture of this size can be uploaded to a GPU whose largest texture side is `maxTextureSize`. */
export function fitsTextureLimit(width: number, height: number, maxTextureSize: number): boolean {
  return width <= maxTextureSize && height <= maxTextureSize;
}

/**
 * Fetch `terrain/<name>.json` and `terrain/<name>.jpg`, check the sidecar against the terrain grid and
 * decode the JPEG into RGBA bytes. Throws with a plain reason on any failure.
 */
export async function loadPhoto(name: string, grid: GridIdentity): Promise<PhotoData> {
  const metaRes = await fetch(assetUrl(`terrain/${name}.json`));
  if (!metaRes.ok) throw new Error(`photo metadata: HTTP ${metaRes.status}`);
  const parsed = PhotoJsonSchema.safeParse(await metaRes.json());
  if (!parsed.success) throw new Error(`photo metadata ${name}.json is not valid: ${z.prettifyError(parsed.error)}`);
  const meta = parsed.data;
  const mismatch = mismatchWithGrid(meta, grid);
  if (mismatch) throw new Error(`photo ${name} does not fit the terrain: ${mismatch}`);

  const imgRes = await fetch(assetUrl(`terrain/${name}.jpg`));
  if (!imgRes.ok) throw new Error(`photo image: HTTP ${imgRes.status}`);
  const blob = await imgRes.blob();
  // No colour conversion: the bytes go straight into an sRGB texture, as the plain colours do.
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  if (bitmap.width !== meta.width || bitmap.height !== meta.height) {
    bitmap.close();
    throw new Error(`photo image is ${bitmap.width}x${bitmap.height}, metadata says ${meta.width}x${meta.height}`);
  }
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(meta.width, meta.height)
      : Object.assign(document.createElement('canvas'), { width: meta.width, height: meta.height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) {
    bitmap.close();
    throw new Error('2D canvas is not available to decode the photo');
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = ctx.getImageData(0, 0, meta.width, meta.height);
  return { meta, pixels: { width: meta.width, height: meta.height, data: image.data } };
}
