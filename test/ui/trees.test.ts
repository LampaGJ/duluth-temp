import { CustomBlending, OneFactor, PerspectiveCamera, ZeroFactor } from 'three';
import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../../src/geo';
import { LIGHT_ALTITUDE_DEG, LIGHT_AZIMUTH_DEG } from '../../src/scene/shade';
import { TILE_CAPACITY, TREE_BUDGET } from '../../src/scene/treePlacement';
import {
  TREE_BOX_HALF_KM,
  TREE_SHADER_MARKER,
  TREE_WIDTHS,
  TreeLayer,
  broadleafField,
  coniferField,
  decodeGround,
  encodeGround,
  groundBrightness,
  lightDirection,
  sampleHeights,
  spriteExtent,
  treeAffine,
  treeWorldXZ,
  vertexBrightness,
  type TreeGridInput,
} from '../../src/scene/trees';

describe('baked light', () => {
  it('points from the hillshade sun: north-west and 45 degrees up, in x east, y up, z south', () => {
    const [x, y, z] = lightDirection();
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    expect(LIGHT_AZIMUTH_DEG).toBe(315);
    expect(LIGHT_ALTITUDE_DEG).toBe(45);
    expect(x).toBeCloseTo(-0.5, 9);
    expect(y).toBeCloseTo(Math.SQRT1_2, 9);
    expect(z).toBeCloseTo(-0.5, 9);
  });

  it('brightness is 0.62 + 0.38 max(0, n.L), darker toward the bottom', () => {
    expect(vertexBrightness([0, 1, 0], 1)).toBeCloseTo(0.62 + 0.38 * Math.SQRT1_2, 9);
    expect(vertexBrightness([0, -1, 0], 1)).toBeCloseTo(0.62, 9); // facing away: ambient only
    expect(vertexBrightness([0, 1, 0], 0)).toBeLessThan(vertexBrightness([0, 1, 0], 1));
    expect(vertexBrightness([0, 1, 0], 0)).toBeGreaterThan(0.5);
  });

  it('a sprite takes the brightness of the ground under it: level ground about 1, a shaded slope darker, as shadeFactor', () => {
    expect(groundBrightness(Math.SQRT1_2)).toBeCloseTo(1.007, 3);
    expect(groundBrightness(0.2)).toBeCloseTo(0.5, 9);
    expect(groundBrightness(1)).toBe(1.3);
  });
});

describe('sampleHeights', () => {
  const meta = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 6, height: 5, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const heights = Float32Array.from({ length: 30 }, (_, k) => 100 + (k % 6) * 7 + Math.floor(k / 6) * 13 + (k % 4));

  it('is the sample itself at a pixel centre and bilinear between', () => {
    expect(sampleHeights(heights, 6, 5, 2.5, 1.5)).toBe(heights[1 * 6 + 2]);
    const mid = sampleHeights(heights, 6, 5, 3, 1.5) as number;
    expect(mid).toBeCloseTo(((heights[8] as number) + (heights[9] as number)) / 2, 4);
  });

  it('agrees with the terrain frame', () => {
    const frame = createTerrainFrame(meta, heights);
    for (const [x, z] of [
      [0.012, 0.02],
      [-0.07, 0.05],
      [0.1, -0.08],
    ] as const) {
      const ll = frame.worldToLonLat(x, z);
      const want = frame.elevationAt(ll.lon, ll.lat) as number;
      expect(sampleHeights(heights, 6, 5, x / frame.kmPerPx + 3, z / frame.kmPerPx + 2.5)).toBeCloseTo(want, 4);
    }
  });

  it('clamps to the edge pixels and does not read outside the array', () => {
    expect(sampleHeights(heights, 6, 5, -5, -5)).toBe(heights[0]);
    expect(sampleHeights(heights, 6, 5, 99, 99)).toBe(heights[29]);
  });
});

describe('treeWorldXZ', () => {
  const inner = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const frame = createTerrainFrame(inner);

  it('puts the centre of the box at the world origin when the box is centred on the inner map', () => {
    // a zoom 9 box whose centre is the inner centre: inner centre in zoom 9 px is (1050, 2040) / 4
    const box = { zoom: 9, originPx: { x: 1050 / 4 - 10, y: 2040 / 4 - 10 }, width: 20, height: 20 };
    const c = treeWorldXZ(frame, box, 0.5, 0.5);
    expect(c.x).toBeCloseTo(0, 9);
    expect(c.z).toBeCloseTo(0, 9);
  });

  it('x grows east and z grows south, by km per inner pixel', () => {
    const box = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80 };
    const a = treeWorldXZ(frame, box, 0, 0);
    const b = treeWorldXZ(frame, box, 1, 1);
    expect(a.x).toBeCloseTo(-50 * frame.kmPerPx, 9);
    expect(a.z).toBeCloseTo(-40 * frame.kmPerPx, 9);
    expect(b.x).toBeCloseTo(50 * frame.kmPerPx, 9);
    expect(b.z).toBeCloseTo(40 * frame.kmPerPx, 9);
  });
});

describe('ground heights', () => {
  it('stores the ground in 1/32 m steps from -100 m, and clamps', () => {
    for (const m of [-100, -3.2, 0, 183.5, 250.03, 601.9, 1900]) {
      expect(Math.abs(decodeGround(encodeGround(m)) - m)).toBeLessThanOrEqual(1 / 64 + 1e-9);
    }
    expect(encodeGround(-500)).toBe(0);
    expect(encodeGround(5000)).toBe(65535);
    expect(encodeGround(Number.NaN)).toBe(0);
    expect(decodeGround(0)).toBe(-100);
  });
});

describe('treeAffine', () => {
  const inner = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const frame = createTerrainFrame(inner);
  const box = { zoom: 9, originPx: { x: 240, y: 495 }, width: 30, height: 30 };

  it('equals treeWorldXZ at any fraction', () => {
    const { origin, span } = treeAffine(frame, box);
    for (const [fx, fy] of [
      [0, 0],
      [1, 1],
      [0.25, 0.8],
      [0.5, 0.5],
      [0.913, 0.07],
    ] as const) {
      const w = treeWorldXZ(frame, box, fx, fy);
      expect(origin[0] + span[0] * fx).toBeCloseTo(w.x, 9);
      expect(origin[1] + span[1] * fy).toBeCloseTo(w.z, 9);
    }
  });
});

describe('sprite silhouettes', () => {
  const pitches = Array.from({ length: 19 }, (_, k) => (k * 5 * Math.PI) / 180); // 0 to 90 degrees

  it('a conifer seen from the side is a triangle: inside low in the middle, outside beside the apex', () => {
    const ratio = 0.45;
    const H = 2 / ratio;
    expect(coniferField(0, 0.2, ratio, 0)).toBeLessThan(0);
    expect(coniferField(0.9, 0.05, ratio, 0)).toBeLessThan(0);
    expect(coniferField(0.5, H * 0.9, ratio, 0)).toBeGreaterThan(0);
    expect(coniferField(0, H * 0.98, ratio, 0)).toBeLessThan(0);
    expect(coniferField(0, H * 1.02, ratio, 0)).toBeGreaterThan(0);
    expect(coniferField(1.05, 0.05, ratio, 0)).toBeGreaterThan(0);
  });

  it('both shapes are the unit circle from straight above', () => {
    for (const ratio of TREE_WIDTHS) {
      for (const field of [coniferField, broadleafField]) {
        for (let k = 0; k < 16; k++) {
          const a = (k * Math.PI) / 8;
          expect(field(0.97 * Math.cos(a), 0.97 * Math.sin(a), ratio, 1)).toBeLessThan(0);
          expect(field(1.03 * Math.cos(a), 1.03 * Math.sin(a), ratio, 1)).toBeGreaterThan(0);
        }
      }
    }
  });

  it('the apex of a conifer is inside at every pitch below straight down', () => {
    for (const ratio of TREE_WIDTHS.slice(3)) {
      for (const p of pitches.slice(0, -1)) {
        const H = (2 / ratio) * Math.cos(p);
        expect(coniferField(0, H * 0.99, ratio, Math.sin(p))).toBeLessThan(0);
      }
    }
  });

  it('a broadleaf crown seen from the side is an ellipse of half-height 1/ratio standing on the base', () => {
    const ratio = 0.8;
    const hh = 1 / ratio;
    expect(broadleafField(0, hh, ratio, 0)).toBeCloseTo(-1, 9);
    expect(broadleafField(0, 2 * hh - 0.01, ratio, 0)).toBeLessThan(0);
    expect(broadleafField(0, 2 * hh + 0.01, ratio, 0)).toBeGreaterThan(0);
    expect(broadleafField(0.99, hh, ratio, 0)).toBeLessThan(0);
    expect(broadleafField(1.01, hh, ratio, 0)).toBeGreaterThan(0);
  });

  it('the one quad contains both silhouettes at every pitch and for every width', () => {
    // Offenders are counted and checked once per case: one `expect` per grid point (over a million) runs past the
    // build server's 5 s test limit.
    let checked = 0;
    for (const ratio of TREE_WIDTHS) {
      for (const p of pitches) {
        const sinP = Math.sin(p);
        const q = spriteExtent(ratio, sinP);
        expect(q.across).toBe(1);
        // every point of a fine grid around the quad that is outside it is outside both shapes
        const pad = 0.5;
        const n = 120;
        let coniferInside = 0;
        let broadleafInside = 0;
        for (let i = 0; i <= n; i++) {
          for (let j = 0; j <= n; j++) {
            const x = -1 - pad + ((2 + 2 * pad) * i) / n;
            const y = q.low - pad + ((q.high - q.low + 2 * pad) * j) / n;
            const inQuad = Math.abs(x) <= 1 && y >= q.low && y <= q.high;
            if (inQuad) continue;
            checked++;
            // `!(f > 0)` also counts a NaN as an offender
            if (!(coniferField(x, y, ratio, sinP) > 0)) coniferInside++;
            if (!(broadleafField(x, y, ratio, sinP) > 0)) broadleafInside++;
          }
        }
        expect({ ratio, pitchDeg: Math.round((p * 180) / Math.PI), coniferInside, broadleafInside }).toEqual({
          ratio,
          pitchDeg: Math.round((p * 180) / Math.PI),
          coniferInside: 0,
          broadleafInside: 0,
        });
      }
    }
    expect(checked).toBeGreaterThan(100_000);
  });
});

describe('TreeLayer', () => {
  // An inner map of 40 x 30 px at zoom 11 (about 2.1 x 1.6 km at Duluth) centred on the world origin, flat at 250 m, under full canopy 15 m tall.
  const meta = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 40, height: 30, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: 183.5 };
  const frame = createTerrainFrame(meta);
  const grid = (): TreeGridInput => {
    const rgba = new Uint8Array(40 * 30 * 4);
    for (let k = 0; k < 40 * 30; k++) {
      rgba[k * 4] = 255;
      rgba[k * 4 + 1] = 15;
    }
    return { meta, heights: new Float32Array(40 * 30).fill(250), shade: new Float32Array(40 * 30).fill(0.7), rgba, coverLevels: 16, heightStepM: 1 };
  };
  const camera = (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
    const c = new PerspectiveCamera(40, 1.6, 0.05, 400);
    c.position.set(x, y, z);
    c.lookAt(tx, ty, tz);
    c.updateMatrixWorld();
    return c;
  };
  /** Run updates until the layer settles (a bounded number of frames). */
  const settle = (layer: TreeLayer, cam: PerspectiveCamera, groundY: number): number => {
    let frames = 1;
    while (layer.update(cam, groundY) && frames < 500) frames++;
    return frames;
  };

  it('draws nothing until it follows a view, then builds a few tiles per frame until it settles, in one draw call', () => {
    const shown: number[] = [];
    const layer = new TreeLayer(frame, grid(), 5, true, undefined, undefined, (n) => shown.push(n));
    layer.setPixelsPerRadian(1236);
    expect(layer.stats.shown).toBe(0);
    expect(layer.mesh.geometry.instanceCount).toBe(0);
    const cam = camera(0, 1.25 + 0.5, 0.6, 0, 1.25, 0);
    const frames = settle(layer, cam, 1.25);
    expect(frames).toBeGreaterThan(1);
    expect(frames).toBeLessThan(500);
    expect(layer.stats.shown).toBeGreaterThan(1000);
    expect(layer.stats.drawCalls).toBe(1);
    expect(layer.group.children).toHaveLength(1);
    expect(layer.mesh.geometry.instanceCount % TILE_CAPACITY).toBe(0);
    expect(layer.mesh.geometry.instanceCount).toBeLessThanOrEqual(TREE_BUDGET);
    expect(shown.at(-1)).toBe(layer.stats.shown);
    // settled: a repeat of the same view does no work and asks for no frame
    expect(layer.update(cam, 1.25)).toBe(false);
  });

  it('the buffers are the fixed budget, and no view needs more', () => {
    const layer = new TreeLayer(frame, grid(), 5, true);
    expect(layer.pos.length).toBe(TREE_BUDGET * 4);
    expect(layer.info.length).toBe(TREE_BUDGET * 4);
    layer.setPixelsPerRadian(1236);
    let over = 0;
    for (const [x, y, z] of [
      [0, 1.3, 0.3],
      [0.5, 2, 1],
      [-0.4, 4, -0.2],
      [0, 1.26, 0.05],
    ] as const) {
      settle(layer, camera(x, y, z, 0, 1.25, 0), 1.25);
      if (layer.mesh.geometry.instanceCount > TREE_BUDGET) over++;
    }
    expect(over).toBe(0);
  });

  it('keeps every tree out of a building footprint', () => {
    const layer = new TreeLayer(frame, grid(), 5, true);
    layer.setPixelsPerRadian(1236);
    // one 200 m square building in the middle of the map (the map centre is grid pixel 20, 15)
    layer.setFootprints({ buildings: { count: 1, x: Float32Array.of(20), y: Float32Array.of(15), widthM: Float32Array.of(200), depthM: Float32Array.of(200), angleDeg: Float32Array.of(0) } });
    settle(layer, camera(0, 1.25 + 0.5, 0.6, 0, 1.25, 0), 1.25);
    let inside = 0;
    let near = 0;
    for (let k = 0; k < layer.mesh.geometry.instanceCount; k++) {
      if ((layer.pos[k * 4 + 3] as number) === 0) continue;
      const x = ((layer.pos[k * 4] as number) / 65535) * 2 * TREE_BOX_HALF_KM - TREE_BOX_HALF_KM;
      const z = ((layer.pos[k * 4 + 1] as number) / 65535) * 2 * TREE_BOX_HALF_KM - TREE_BOX_HALF_KM;
      if (Math.abs(x) < 0.098 && Math.abs(z) < 0.098) inside++;
      if (Math.abs(x) < 0.2 && Math.abs(z) < 0.2) near++;
    }
    expect(inside).toBe(0);
    expect(near).toBeGreaterThan(50);
  });

  it('the exaggeration is a uniform: the structure share is handed to the shader too', () => {
    const layer = new TreeLayer(frame, grid(), 5, true);
    expect(layer.uniforms.uStructExag.value).toBe(3);
    layer.setExaggeration(10);
    expect(layer.uniforms.uExag.value).toBe(10);
    expect(layer.uniforms.uStructExag.value).toBe(5.5);
  });

  it('carries the shader marker, the hillshade and the neighborhood and field tints in its vertex shader', () => {
    const vs = new TreeLayer(frame, grid(), 5, true).material.vertexShader;
    expect(vs).toContain(`#define ${TREE_SHADER_MARKER} 1`);
    expect(vs).toMatch(/min\(1\.3, 0\.3 \+ aInfo\.r\)/);
    expect(vs).toMatch(/hoodAt\(base\.xz\)/);
    expect(vs).toMatch(/fieldAt\(base\.xz\)/); // the ground stage's own field sampler (hoodOverlay.ts), not a copy
    expect(vs).toMatch(/uniform sampler2D uFieldMap;/);
  });

  it('turns on alpha to coverage only when the drawing buffer is multisampled, and cuts at 0.5 otherwise', () => {
    const ms = new TreeLayer(frame, grid(), 5, true);
    expect(ms.material.alphaToCoverage).toBe(true);
    expect(ms.material.transparent).toBe(false);
    expect(ms.material.defines?.TREE_HARD_EDGE).toBeUndefined();
    const plain = new TreeLayer(frame, grid(), 5, false);
    expect(plain.material.alphaToCoverage).toBe(false);
    expect(plain.material.defines?.TREE_HARD_EDGE).toBe(1);
    expect(plain.material.fragmentShader).toMatch(/alpha < 0\.5/);
  });

  it('replaces the colour but keeps the alpha already in the drawing buffer (the canvas is composited over the page)', () => {
    const m = new TreeLayer(frame, grid(), 5, true).material;
    expect(m.blending).toBe(CustomBlending);
    expect([m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha]).toEqual([OneFactor, ZeroFactor, ZeroFactor, OneFactor]);
  });

  it('hides and shows the whole layer, and does no work while hidden', () => {
    const layer = new TreeLayer(frame, grid(), 5, true);
    layer.setVisible(false);
    expect(layer.group.visible).toBe(false);
    expect(layer.update(camera(0, 1.5, 0.5, 0, 1.25, 0), 1.25)).toBe(false);
    layer.setVisible(true);
    expect(layer.group.visible).toBe(true);
  });
});
