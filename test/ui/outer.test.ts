import { describe, expect, it } from 'vitest';
import { createTerrainFrame, globalPxToLonLat, type TerrainMeta } from '../../src/geo';
import {
  buildOuterGeometry,
  discRadiusKm,
  innerExtent,
  keepTriangle,
  OUTER_MAX_VERTICES,
  outerCoversDisc,
  outerSampleToWorld,
  OVERLAP_KM,
  innerLocalMinKm,
  pixelSizeKm,
  rimAlpha,
  SEAM_BLEND_KM,
  seamDistances,
  seamHeightKm,
  SINK_KM,
  SINK_RAMP_KM,
  type OuterTerrainData,
} from '../../src/scene/outer';
import { hillshade } from '../../src/scene/shade';
import { buildTerrainGeometries, OuterTerrainJsonSchema, TerrainJsonSchema, type TerrainData } from '../../src/scene/terrain';
import innerJson from '../../public/terrain/duluth.json';
import outerJson from '../../public/terrain/duluth-outer.json';
import outerPng from '../../public/terrain/duluth-outer.png?inline';

/** The same crop as public/terrain/duluth.json: zoom 11, 875 x 745. */
function innerMeta(): TerrainMeta {
  const zoom = 11;
  const originPx = { x: 127503, y: 184512 };
  const width = 875;
  const height = 745;
  const nw = globalPxToLonLat(originPx.x, originPx.y, zoom);
  const se = globalPxToLonLat(originPx.x + width, originPx.y + height, zoom);
  return { zoom, originPx, width, height, bounds: { west: nw.lon, east: se.lon, south: se.lat, north: nw.lat }, waterLevelM: 183.5 };
}

const WIDTHS = 1.5;

/** A zoom 9 crop that covers the disc square, flat at 200 m. */
function syntheticOuter(frame = createTerrainFrame(innerMeta())): OuterTerrainData {
  const inner = frame.meta;
  const scale = 2 ** (9 - inner.zoom);
  const cx = (inner.originPx.x + inner.width / 2) * scale;
  const cy = (inner.originPx.y + inner.height / 2) * scale;
  const half = WIDTHS * inner.width * scale;
  const x0 = Math.floor(cx - half);
  const y0 = Math.floor(cy - half);
  const width = Math.ceil(cx + half) - x0;
  const height = Math.ceil(cy + half) - y0;
  const nw = globalPxToLonLat(x0, y0, 9);
  const se = globalPxToLonLat(x0 + width, y0 + height, 9);
  const meta = {
    zoom: 9,
    originPx: { x: x0, y: y0 },
    width,
    height,
    bounds: { west: nw.lon, east: se.lon, south: se.lat, north: nw.lat },
    waterLevelM: 183.5,
    encoding: 'terrarium' as const,
    minElevM: 183.5,
    maxElevM: 400,
    attribution: 'test',
    source: 'test',
    discRadiusInnerWidths: WIDTHS,
    despike: { window: 3, thresholdM: 60, replaced: 0 },
  };
  const heights = new Float32Array(width * height).fill(200);
  return { meta, heights, minElevM: 200, maxElevM: 200, radiusKm: discRadiusKm(frame, WIDTHS) };
}

describe('rimAlpha', () => {
  const R = 69;
  it('is 1 from the centre out to 0.9 R', () => {
    expect(rimAlpha(0, R)).toBe(1);
    expect(rimAlpha(0.5 * R, R)).toBe(1);
    expect(rimAlpha(0.9 * R, R)).toBe(1);
  });
  it('falls linearly from 1 at 0.9 R to 0 at R', () => {
    expect(rimAlpha(0.95 * R, R)).toBeCloseTo(0.5, 9);
    expect(rimAlpha(0.925 * R, R)).toBeCloseTo(0.75, 9);
    expect(rimAlpha(R, R)).toBe(0);
  });
  it('is 0 beyond R and for a degenerate radius', () => {
    expect(rimAlpha(1.01 * R, R)).toBe(0);
    expect(rimAlpha(500, R)).toBe(0);
    expect(rimAlpha(1, 0)).toBe(0);
  });
});

describe('disc and outer-bounds maths', () => {
  const frame = createTerrainFrame(innerMeta());

  it('takes the radius as 1.5 map widths, about 69 km', () => {
    expect(discRadiusKm(frame, 1.5)).toBeCloseTo(1.5 * frame.widthKm, 9);
    expect(discRadiusKm(frame, 1.5)).toBeGreaterThan(67);
    expect(discRadiusKm(frame, 1.5)).toBeLessThan(71);
  });

  it('knows a zoom 9 pixel is four zoom 11 pixels', () => {
    expect(pixelSizeKm(frame, 11)).toBeCloseTo(frame.kmPerPx, 12);
    expect(pixelSizeKm(frame, 9) / pixelSizeKm(frame, 11)).toBeCloseTo(4, 12);
  });

  it('places outer samples with the inner frame: identical at the inner zoom, linear in x and z at zoom 9', () => {
    const same = outerSampleToWorld(frame, frame.meta, 10, 20);
    const direct = frame.sampleToWorld(10, 20);
    expect(same.x).toBeCloseTo(direct.x, 9);
    expect(same.z).toBeCloseTo(direct.z, 9);
    const { meta } = syntheticOuter(frame);
    const a = outerSampleToWorld(frame, meta, 0, 0);
    const b = outerSampleToWorld(frame, meta, 4, 0);
    const c = outerSampleToWorld(frame, meta, 0, 4);
    expect(b.x - a.x).toBeCloseTo(4 * pixelSizeKm(frame, 9), 6);
    expect(b.z).toBeCloseTo(a.z, 9);
    expect(c.z - a.z).toBeCloseTo(4 * pixelSizeKm(frame, 9), 6);
    expect(c.x).toBeCloseTo(a.x, 9);
  });

  it('checks that the outer crop covers the whole disc square', () => {
    const R = discRadiusKm(frame, 1.5);
    const outer = syntheticOuter(frame);
    expect(outerCoversDisc(frame, outer.meta, R)).toBe(true);
    // Shrink the crop by 10 px on one side: the disc no longer fits.
    expect(outerCoversDisc(frame, { ...outer.meta, width: outer.meta.width - 10 }, R)).toBe(false);
    expect(outerCoversDisc(frame, outer.meta, R * 1.1)).toBe(false);
  });

  it('centres the outer crop on the inner crop', () => {
    const { meta } = syntheticOuter(frame);
    const nw = outerSampleToWorld(frame, meta, 0, 0);
    const se = outerSampleToWorld(frame, meta, meta.width - 1, meta.height - 1);
    expect((nw.x + se.x) / 2).toBeLessThan(0.2);
    expect((nw.x + se.x) / 2).toBeGreaterThan(-0.2);
    expect(Math.abs((nw.z + se.z) / 2)).toBeLessThan(0.2);
  });
});

describe('seam maths', () => {
  const ext = { hx: 20, hz: 15 };

  it('measures distance outside and depth inside the inner mesh extent', () => {
    expect(seamDistances(0, 0, ext)).toEqual({ outside: 0, inside: 15 });
    expect(seamDistances(18, 0, ext)).toEqual({ outside: 0, inside: 2 });
    expect(seamDistances(23, 0, ext)).toEqual({ outside: 3, inside: 0 });
    expect(seamDistances(24, 18, ext).outside).toBeCloseTo(5, 9);
    expect(seamDistances(20, 0, ext)).toEqual({ outside: 0, inside: 0 });
  });

  it('keeps a triangle unless it is wholly outside the disc or wholly well inside the inner mesh', () => {
    const R = 69;
    const p = (x: number, z: number) => ({ x, z });
    // wholly outside the disc
    expect(keepTriangle([p(70, 0), p(71, 0), p(70, 1)], R, ext)).toBe(false);
    // straddles the disc edge
    expect(keepTriangle([p(68, 0), p(70, 0), p(69, 1)], R, ext)).toBe(true);
    // wholly inside the inner mesh, deeper than the overlap
    expect(keepTriangle([p(0, 0), p(1, 0), p(0, 1)], R, ext)).toBe(false);
    // inside, but within the overlap of the edge: kept, so the seam has no crack
    expect(keepTriangle([p(19.9, 0), p(19.8, 1), p(19.5, 0)], R, ext)).toBe(true);
    // one vertex on the far side of the inner edge: kept
    expect(keepTriangle([p(19, 0), p(21, 0), p(19, 1)], R, ext)).toBe(true);
    // an overlap-sized margin is the cut-off
    const deep = 20 - OVERLAP_KM - 0.001;
    expect(keepTriangle([p(deep, 0), p(deep - 0.1, 1), p(deep - 0.2, 0)], R, ext)).toBe(false);
  });

  it('makes the outer height meet the inner height at the seam and sink beneath it inside', () => {
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: 0 })).toBeCloseTo(0.2, 12);
    expect(seamHeightKm(0.3, 0.2, { outside: SEAM_BLEND_KM, inside: 0 })).toBeCloseTo(0.3, 12);
    expect(seamHeightKm(0.3, 0.2, { outside: 3 * SEAM_BLEND_KM, inside: 0 })).toBeCloseTo(0.3, 12);
    expect(seamHeightKm(0.3, 0.2, { outside: SEAM_BLEND_KM / 2, inside: 0 })).toBeCloseTo(0.25, 12);
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: 5 })).toBeCloseTo(0.2 - SINK_KM, 12);
    // The sink builds up over SINK_RAMP_KM.
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: SINK_RAMP_KM / 2 })).toBeCloseTo(0.2 - SINK_KM / 2, 12);
  });

  it('drops to the lowest nearby inner height inside, so it cannot rise above the inner surface', () => {
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: 5 }, 0.17)).toBeCloseTo(0.17 - SINK_KM, 12);
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: 0 }, 0.17)).toBeCloseTo(0.2, 12); // still meets at the edge
    // A local minimum above the surface height changes nothing.
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: 5 }, 0.25)).toBeCloseTo(0.2 - SINK_KM, 12);
    expect(seamHeightKm(0.3, 0.2, { outside: 0, inside: SINK_RAMP_KM / 2 }, 0.14)).toBeCloseTo(0.17 - SINK_KM / 2, 12);
  });
});

describe('outer hillshade cell size', () => {
  it('gives the same shade to the same real slope at the coarse and the fine cell size', () => {
    const frame = createTerrainFrame(innerMeta());
    const fineM = pixelSizeKm(frame, 11) * 1000;
    const coarseM = pixelSizeKm(frame, 9) * 1000;
    const n = 7;
    const slope = 0.12; // metres of rise per metre of ground, toward the south-east
    const plane = (cellM: number) => {
      const out = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out[j * n + i] = 200 + slope * cellM * (i + j);
      return out;
    };
    const fine = hillshade(plane(fineM), n, n, fineM)[3 * n + 3] ?? -1;
    const coarse = hillshade(plane(coarseM), n, n, coarseM)[3 * n + 3] ?? -2;
    expect(coarse).toBeCloseTo(fine, 5);
    // And the wrong cell size (the inner one) would have made the relief four times too strong.
    const wrong = hillshade(plane(coarseM), n, n, fineM)[3 * n + 3] ?? -3;
    expect(Math.abs(wrong - fine)).toBeGreaterThan(0.05);
  });
});

describe('buildOuterGeometry', () => {
  const frame = createTerrainFrame(innerMeta());
  const outer = syntheticOuter(frame);
  const built = buildOuterGeometry(frame, outer);
  const pos = built.geometry.getAttribute('position');
  const color = built.geometry.getAttribute('color');
  const index = built.geometry.getIndex();
  const R = outer.radiusKm;
  const ext = innerExtent(frame);

  it('stays within the vertex budget and counts what it built', () => {
    expect(OUTER_MAX_VERTICES).toBeLessThanOrEqual(120_000);
    expect(built.vertexCount).toBe(pos.count);
    expect(built.vertexCount).toBeGreaterThan(10_000);
    expect(built.vertexCount).toBeLessThanOrEqual(OUTER_MAX_VERTICES);
    expect(built.triangleCount).toBe((index?.count ?? 0) / 3);
  });

  it('carries the rim alpha of each vertex in a 4-component colour attribute', () => {
    expect(color.itemSize).toBe(4);
    for (let k = 0; k < pos.count; k += 97) {
      const d = Math.hypot(pos.getX(k), pos.getZ(k));
      expect(color.getW(k)).toBeCloseTo(rimAlpha(d, R), 5);
      expect(color.getX(k)).toBe(1);
    }
  });

  it('drops triangles wholly outside the disc and wholly inside the inner mesh', () => {
    const idx = index?.array as Uint32Array;
    let deepest = 0;
    for (let t = 0; t < idx.length; t += 3) {
      let anyInside = false;
      let allDeep = true;
      for (let v = 0; v < 3; v++) {
        const k = idx[t + v] as number;
        const x = pos.getX(k);
        const z = pos.getZ(k);
        if (Math.hypot(x, z) < R) anyInside = true;
        const d = seamDistances(x, z, ext);
        if (!(d.outside === 0 && d.inside >= OVERLAP_KM)) allDeep = false;
        deepest = Math.max(deepest, d.inside);
      }
      expect(anyInside).toBe(true);
      expect(allDeep).toBe(false);
    }
    // There is an overlap band under the inner mesh, and it is thin.
    expect(deepest).toBeGreaterThan(0);
    expect(deepest).toBeLessThan(OVERLAP_KM + 3 * pixelSizeKm(frame, 9) * 2);
  });

  it('leaves no gap: every probe point in the disc outside the inner mesh lies in a kept triangle', () => {
    const idx = index?.array as Uint32Array;
    const probes: [number, number][] = [];
    for (const e of [0.01, 0.2, 1.1]) {
      for (const s of [-0.7, -0.2, 0.3, 0.9]) {
        probes.push([ext.hx + e, s * ext.hz], [-ext.hx - e, s * ext.hz], [s * ext.hx, ext.hz + e], [s * ext.hx, -ext.hz - e]);
      }
    }
    for (let a = 0; a < 360; a += 17) {
      const r = (0.4 + (a % 5) * 0.1) * R;
      probes.push([r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180)]);
    }
    const inTri = (px: number, pz: number, k0: number, k1: number, k2: number) => {
      const ax = pos.getX(k0),
        az = pos.getZ(k0),
        bx = pos.getX(k1),
        bz = pos.getZ(k1),
        cx = pos.getX(k2),
        cz = pos.getZ(k2);
      const s1 = (bx - ax) * (pz - az) - (bz - az) * (px - ax);
      const s2 = (cx - bx) * (pz - bz) - (cz - bz) * (px - bx);
      const s3 = (ax - cx) * (pz - cz) - (az - cz) * (px - cx);
      const neg = s1 < -1e-9 || s2 < -1e-9 || s3 < -1e-9;
      const posv = s1 > 1e-9 || s2 > 1e-9 || s3 > 1e-9;
      return !(neg && posv);
    };
    for (const [px, pz] of probes) {
      const d = seamDistances(px, pz, ext);
      if (d.outside === 0) continue; // the inner mesh covers it
      if (Math.hypot(px, pz) > 0.95 * R) continue;
      let found = false;
      for (let t = 0; t < idx.length && !found; t += 3) found = inTri(px, pz, idx[t] as number, idx[t + 1] as number, idx[t + 2] as number);
      expect(found, `probe (${px.toFixed(2)}, ${pz.toFixed(2)})`).toBe(true);
    }
  });

  it('sinks beneath the inner height where the outer mesh lies deep under the inner mesh', () => {
    let insideSeen = false;
    for (let k = 0; k < pos.count; k++) {
      const d = seamDistances(pos.getX(k), pos.getZ(k), ext);
      if (d.outside === 0 && d.inside >= OVERLAP_KM) {
        insideSeen = true;
        // Inner is flat 0 in this synthetic frame (no heights), so the fallback is the outer height minus the sink.
        expect(pos.getY(k)).toBeLessThan(0.2);
      }
    }
    expect(insideSeen).toBe(true);
  });

  it('puts the mesh in the shared world frame and uses km for height', () => {
    // Flat 200 m everywhere: y is 0.2 km except where the seam logic sinks it.
    let high = 0;
    for (let k = 0; k < pos.count; k++) high = Math.max(high, pos.getY(k));
    expect(high).toBeCloseTo(0.2, 6);
  });
});

/** An inner terrain with smooth hills (+/- 40 m over a few km), and the outer grid sampled from the same surface. */
function hillyWorld() {
  const meta = innerMeta();
  const bare = createTerrainFrame(meta);
  const surface = (x: number, z: number) => 250 + 40 * Math.sin(x / 1.3) * Math.cos(z / 1.7);
  const heights = new Float32Array(meta.width * meta.height);
  for (let j = 0; j < meta.height; j++) {
    for (let i = 0; i < meta.width; i++) {
      const w = bare.sampleToWorld(i, j);
      heights[j * meta.width + i] = surface(w.x, w.z);
    }
  }
  const frame = createTerrainFrame(meta, heights);
  const base = syntheticOuter(frame);
  const outerHeights = new Float32Array(base.heights.length);
  for (let j = 0; j < base.meta.height; j++) {
    for (let i = 0; i < base.meta.width; i++) {
      const w = outerSampleToWorld(frame, base.meta, i, j);
      outerHeights[j * base.meta.width + i] = surface(w.x, w.z);
    }
  }
  const outer: OuterTerrainData = { ...base, heights: outerHeights };
  return { meta, frame, outer, surface };
}

describe('the seam against a hilly inner terrain', () => {
  const { frame, outer } = hillyWorld();
  const ext = innerExtent(frame);

  it('finds the lowest inner height around a point', () => {
    const ll = frame.worldToLonLat(0, 0);
    const here = (frame.elevationAt(ll.lon, ll.lat) ?? 0) / 1000;
    const low = innerLocalMinKm(frame, ext, 0, 0);
    expect(low).not.toBeNull();
    expect(low as number).toBeLessThanOrEqual(here + 1e-9);
    // Without heights there is nothing to search.
    expect(innerLocalMinKm(createTerrainFrame(innerMeta()), ext, 0, 0)).toBeNull();
  });

  it('never rises above the inner surface where the outer mesh lies under the inner mesh', () => {
    const built = buildOuterGeometry(frame, outer);
    const pos = built.geometry.getAttribute('position');
    const idx = built.geometry.getIndex()?.array as Uint32Array;
    let checked = 0;
    let worst = -Infinity;
    for (let t = 0; t < idx.length; t += 3) {
      const ks = [idx[t] as number, idx[t + 1] as number, idx[t + 2] as number];
      if (!ks.every((k) => seamDistances(pos.getX(k), pos.getZ(k), ext).inside >= SINK_RAMP_KM)) continue;
      // The centroid of the triangle, outer height against inner surface height.
      const c = (f: (k: number) => number) => (f(ks[0] as number) + f(ks[1] as number) + f(ks[2] as number)) / 3;
      const ll = frame.worldToLonLat(
        c((k) => pos.getX(k)),
        c((k) => pos.getZ(k)),
      );
      const centroidY = c((k) => pos.getY(k));
      const innerKm = (frame.elevationAt(ll.lon, ll.lat) ?? 0) / 1000;
      worst = Math.max(worst, centroidY - innerKm);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
    expect(worst).toBeLessThanOrEqual(0.0005); // within half a metre, and in practice well below
  });
});

describe('the inner skirt', () => {
  it('has texture coordinates, equal top and bottom, so it can take the colour of the edge', () => {
    const meta = innerMeta();
    const small = { ...meta, width: 12, height: 9 };
    const heights = new Float32Array(small.width * small.height).fill(250);
    const data: TerrainData = {
      meta: { ...small, encoding: 'terrarium', minElevM: 250, maxElevM: 250, attribution: 't', source: 't' },
      heights,
      frame: createTerrainFrame(small, heights),
      minElevM: 250,
      maxElevM: 250,
    };
    const { skirt } = buildTerrainGeometries(data);
    const uv = skirt.getAttribute('uv');
    const pos = skirt.getAttribute('position');
    expect(uv).toBeDefined();
    expect(uv.count).toBe(pos.count);
    for (let k = 0; k < uv.count; k += 2) {
      expect(uv.getX(k)).toBe(uv.getX(k + 1));
      expect(uv.getY(k)).toBe(uv.getY(k + 1));
      expect(uv.getX(k)).toBeGreaterThan(0);
      expect(uv.getX(k)).toBeLessThan(1);
    }
  });
});

describe('the committed outer terrain files', () => {
  /** Width, height and byte length of a PNG given as a base64 data URL. */
  const pngInfo = (dataUrl: string) => {
    const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
    const u32 = (o: number) => (bin.charCodeAt(o) << 24) | (bin.charCodeAt(o + 1) << 16) | (bin.charCodeAt(o + 2) << 8) | bin.charCodeAt(o + 3);
    return { width: u32(16), height: u32(20), bytes: bin.length };
  };

  it('validates the inner metadata with the Zod schema', () => {
    expect(TerrainJsonSchema.safeParse(innerJson).success).toBe(true);
  });

  it('rejects metadata that is missing a field or has the wrong encoding', () => {
    const { width: _w, ...noWidth } = innerJson;
    expect(TerrainJsonSchema.safeParse(noWidth).success).toBe(false);
    expect(TerrainJsonSchema.safeParse({ ...innerJson, encoding: 'mapbox' }).success).toBe(false);
    expect(OuterTerrainJsonSchema.safeParse(innerJson).success).toBe(false); // no discRadiusInnerWidths
  });

  it('has an outer pair that validates, matches its image, stays under 1 MB and covers the disc', () => {
    const inner = TerrainJsonSchema.parse(innerJson);
    const outer = OuterTerrainJsonSchema.parse(outerJson);
    const size = pngInfo(outerPng);
    expect(size.width).toBe(outer.width);
    expect(size.height).toBe(outer.height);
    expect(size.bytes).toBeLessThanOrEqual(1_000_000);
    expect(outer.zoom).toBe(9);
    const frame = createTerrainFrame(inner);
    expect(outerCoversDisc(frame, outer, discRadiusKm(frame, outer.discRadiusInnerWidths))).toBe(true);
    expect(outer.waterLevelM).toBe(inner.waterLevelM);
  });
});
