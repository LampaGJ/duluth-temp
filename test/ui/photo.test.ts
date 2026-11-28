import { describe, expect, it } from 'vitest';
import innerGrid from '../../public/terrain/duluth.json?raw';
import innerPhoto from '../../public/terrain/duluth-photo.json?raw';
import outerGrid from '../../public/terrain/duluth-outer.json?raw';
import outerPhoto from '../../public/terrain/duluth-outer-photo.json?raw';
import { fitsTextureLimit, mismatchWithGrid, PhotoJsonSchema } from '../../src/scene/photo';

const files: Record<string, string> = {
  duluth: innerGrid,
  'duluth-photo': innerPhoto,
  'duluth-outer': outerGrid,
  'duluth-outer-photo': outerPhoto,
};
const baked = (name: string): unknown => JSON.parse(files[name] as string);

describe('PhotoJsonSchema', () => {
  it('parses both committed photo sidecars', () => {
    const inner = PhotoJsonSchema.parse(baked('duluth-photo'));
    expect([inner.width, inner.height]).toEqual([1750, 1490]);
    expect(inner.bboxSR).toBe(3857);
    expect(inner.licence).toBe('Public domain (USGS NAIP)');
    const outer = PhotoJsonSchema.parse(baked('duluth-outer-photo'));
    expect([outer.width, outer.height]).toEqual([1024, 1024]);
  });

  it('rejects a sidecar with a missing or wrong field', () => {
    const good = baked('duluth-photo') as Record<string, unknown>;
    expect(PhotoJsonSchema.safeParse({ ...good, width: 0 }).success).toBe(false);
    expect(PhotoJsonSchema.safeParse({ ...good, grid: undefined }).success).toBe(false);
    expect(PhotoJsonSchema.safeParse({ ...good, bbox: { xmin: 1 } }).success).toBe(false);
  });
});

describe('mismatchWithGrid', () => {
  const photoMeta = PhotoJsonSchema.parse(baked('duluth-photo'));
  const gridMeta = baked('duluth') as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };

  it('accepts the photo cut for this very elevation grid', () => {
    expect(mismatchWithGrid(photoMeta, gridMeta)).toBeNull();
    const outer = PhotoJsonSchema.parse(baked('duluth-outer-photo'));
    expect(mismatchWithGrid(outer, baked('duluth-outer') as typeof gridMeta)).toBeNull();
  });

  it('names the difference when the elevation grid was re-baked elsewhere or at another size', () => {
    expect(mismatchWithGrid(photoMeta, { ...gridMeta, originPx: { x: gridMeta.originPx.x + 1, y: gridMeta.originPx.y } })).toMatch(/originPx/);
    expect(mismatchWithGrid(photoMeta, { ...gridMeta, zoom: 10 })).toMatch(/zoom/);
    expect(mismatchWithGrid(photoMeta, { ...gridMeta, width: 800 })).toMatch(/size/);
  });
});

describe('fitsTextureLimit', () => {
  it('allows a photo up to the GPU limit and refuses one beyond it in either direction', () => {
    expect(fitsTextureLimit(1750, 1490, 4096)).toBe(true);
    expect(fitsTextureLimit(4096, 4096, 4096)).toBe(true);
    expect(fitsTextureLimit(1750, 1490, 1600)).toBe(false);
    expect(fitsTextureLimit(1000, 2000, 1600)).toBe(false);
  });
});
