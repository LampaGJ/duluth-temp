import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_QUALITY, NAIP_SERVICE, cropBbox, imageryRequests, requestUrl } from '../scripts/lib/imagery.mjs';
import { loadRegistry, planStatic, sourceByKey } from '../scripts/lib/update/index.mjs';

// The addresses scripts/build-imagery.mjs would ask the NAIP image service for, as a pure function of the committed elevation sidecars (issue #58, item
// migrate-heavy-sources). The bake is manual and is not run here; the committed photo sidecars record the address each photo was fetched with, so the pure
// function is checked against them. No network.

const root = join(__dirname, '..');
const json = <T>(rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8')) as T;
type Grid = { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
type Photo = { requestUrl: string; width: number; height: number; bbox: { xmin: number; ymin: number; xmax: number; ymax: number }; quality: number };
const inner = json<Grid>('public/terrain/duluth.json');
const outer = json<Grid>('public/terrain/duluth-outer.json');

describe('the imagery request addresses', () => {
  const requests = imageryRequests({ inner, outer }, DEFAULT_QUALITY);

  it('are, for the inner and the outer photo, the address, size and box the committed photo sidecars recorded', () => {
    expect(requests.map((r) => r.name)).toEqual(['duluth-photo', 'duluth-outer-photo']);
    for (const [r, file] of [
      [requests[0], 'duluth-photo.json'],
      [requests[1], 'duluth-outer-photo.json'],
    ] as const) {
      const recorded = json<Photo>(`public/terrain/${file}`);
      expect({ url: r?.url, width: r?.width, height: r?.height, bbox: r?.bbox, quality: DEFAULT_QUALITY }).toEqual({
        url: recorded.requestUrl,
        width: recorded.width,
        height: recorded.height,
        bbox: recorded.bbox,
        quality: recorded.quality,
      });
    }
  });

  it('asks twice the inner grid for the inner photo and 1024 pixels square for the outer one, on the NAIP image service', () => {
    expect([requests[0]?.width, requests[0]?.height, requests[1]?.width, requests[1]?.height]).toEqual([inner.width * 2, inner.height * 2, 1024, 1024]);
    expect(requests.every((r) => r.url.startsWith(`${NAIP_SERVICE}?bbox=`))).toBe(true);
  });

  it('puts the quality in the address and nothing else, and gives the same list for the same grids', () => {
    const q60 = imageryRequests({ inner, outer }, 60);
    expect(q60.map((r) => r.url)).toEqual(requests.map((r) => r.url.replace('compressionQuality=80', 'compressionQuality=60')));
    expect(imageryRequests({ inner, outer }, DEFAULT_QUALITY)).toEqual(requests);
  });

  it('rounds the box to 0.1 mm, so the address is stable', () => {
    const box = cropBbox(inner);
    expect(Object.values(box).every((v) => Number(v.toFixed(4)) === v)).toBe(true);
    expect(requestUrl(box, 10, 20, 80)).toMatch(/&size=10,20&format=jpg&compressionQuality=80&f=image$/);
  });
});

describe('the imagery entry of the registry', () => {
  const source = sourceByKey(loadRegistry(), 'imagery-naip');

  it('lists the two addresses of a manual run in its plan, the same ones, without making a request', () => {
    const requests = imageryRequests({ inner, outer }, DEFAULT_QUALITY);
    expect(planStatic(source).map((r) => r.url)).toEqual(requests.map((r) => r.url));
    expect(source.budget).toBe(2);
  });
});
