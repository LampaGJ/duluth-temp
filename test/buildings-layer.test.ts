import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InstancedBufferGeometry, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { createTerrainFrame, globalPxToLonLat } from '../src/geo';
import { BuildingsJsonSchema, decodeBuildings, type BuildingRecords } from '../src/scene/buildingData';
import {
  BUILDING_BYTES,
  BUILDING_FADE_FROM_PX,
  BUILDING_FADE_TO_PX,
  BUILDING_JOIN_PX,
  BUILDING_PALETTE,
  BUILDING_PALETTE_TONES,
  BUILDING_SHADER_MARKER,
  BuildingLayer,
  boxGeometryData,
  buildingAffine,
  buildingClass,
  buildingFade,
  buildingPrefixCount,
  buildingSeed,
  groundAndRelief,
  nearestViewDistanceKm,
  packBuildings,
  projectedPx,
  tailSizesM,
  unpackBuilding,
} from '../src/scene/buildings';
import { structureExaggeration } from '../src/scene/structures';
import { EXAGGERATION_DEFAULT } from '../src/ui/exaggeration';

// Every loop over records counts offenders and asserts once: one `expect` per record times out on a CI runner.
const root = join(__dirname, '..');
const header = BuildingsJsonSchema.parse(JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth-buildings.json'), 'utf8')));
const bin = readFileSync(join(root, 'public', 'terrain', 'duluth-buildings.bin'));
const real: BuildingRecords = decodeBuildings(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer, header.counts.total);
const counts = header.prefix.map((p) => p.count);
const PHONE_PX_PER_RAD = 932 / (2 * Math.tan((40 * Math.PI) / 360));

const meta = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
const frame = createTerrainFrame(meta);

/** Hand-made records: x, y in grid pixels, sizes in metres. */
function records(rows: { x: number; y: number; w: number; d: number; a: number; h: number }[]): BuildingRecords {
  const n = rows.length;
  const out: BuildingRecords = {
    count: n,
    x: new Float32Array(n),
    y: new Float32Array(n),
    widthM: new Float32Array(n),
    depthM: new Float32Array(n),
    angleDeg: new Float32Array(n),
    heightM: new Float32Array(n),
  };
  rows.forEach((r, i) => {
    out.x[i] = r.x;
    out.y[i] = r.y;
    out.widthM[i] = r.w;
    out.depthM[i] = r.d;
    out.angleDeg[i] = r.a;
    out.heightM[i] = r.h;
  });
  return out;
}

describe('the box every building is drawn from', () => {
  const box = boxGeometryData();

  it('has five faces and ten triangles, with no bottom face', () => {
    expect(box.index.length / 3).toBe(10);
    expect(box.position.length / 3).toBe(20);
    expect(box.normal.length).toBe(box.position.length);
    let down = 0;
    for (let v = 0; v < 20; v++) if (box.normal[v * 3 + 1] === -1) down++;
    expect(down).toBe(0);
    const faces = new Set<string>();
    for (let v = 0; v < 20; v++) faces.add([box.normal[v * 3], box.normal[v * 3 + 1], box.normal[v * 3 + 2]].join(','));
    expect(faces.size).toBe(5);
  });

  it('stands on y = 0, rises to y = 1 and spans a unit square', () => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < 20; v++) {
      for (let k = 0; k < 3; k++) {
        const c = box.position[v * 3 + k] as number;
        lo[k] = Math.min(lo[k] as number, c);
        hi[k] = Math.max(hi[k] as number, c);
      }
    }
    expect(lo).toEqual([-0.5, 0, -0.5]);
    expect(hi).toEqual([0.5, 1, 0.5]);
  });

  it('winds every triangle counter-clockwise seen from outside, along its stored normal', () => {
    let wrong = 0;
    for (let t = 0; t < 10; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => (box.index[t * 3 + k] as number) * 3);
      const p = (o: number) => [box.position[o] as number, box.position[o + 1] as number, box.position[o + 2] as number];
      const [pa, pb, pc] = [p(a as number), p(b as number), p(c as number)] as [number[], number[], number[]];
      const u = [pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!];
      const v = [pc[0]! - pa[0]!, pc[1]! - pa[1]!, pc[2]! - pa[2]!];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const s = [box.normal[a as number] as number, box.normal[(a as number) + 1] as number, box.normal[(a as number) + 2] as number];
      if (!(n[0]! * s[0]! + n[1]! * s[1]! + n[2]! * s[2]! > 0)) wrong++;
    }
    expect(wrong).toBe(0);
  });
});

describe('the packed instance', () => {
  const rows = [
    { x: 100.5, y: 40.25, w: 36, d: 16, a: 45, h: 10 },
    { x: 3, y: 79.875, w: 225, d: 100, a: 0, h: 2.5 },
    { x: 99.125, y: 0, w: 9, d: 4, a: 90, h: 86.5 },
  ];
  const recs = decodeRoundTrip(rows);

  /** Quantise like the baked file does, so the expectation is what the page reads back. */
  function decodeRoundTrip(r: typeof rows): BuildingRecords {
    const buf = new ArrayBuffer(r.length * 8);
    const view = new DataView(buf);
    r.forEach((b, i) => {
      view.setUint16(i * 8, Math.round(b.x * 8), true);
      view.setUint16(i * 8 + 2, Math.round(b.y * 8), true);
      view.setUint8(i * 8 + 4, Math.round(Math.sqrt(b.w) * 12));
      view.setUint8(i * 8 + 5, Math.round(Math.sqrt(b.d) * 12));
      view.setUint8(i * 8 + 6, Math.round((b.a * 256) / 180));
      view.setUint8(i * 8 + 7, Math.round(b.h * 2));
    });
    return decodeBuildings(buf, r.length);
  }

  it('takes 12 bytes per building: four u16 and four u8', () => {
    const p = packBuildings(recs, Float32Array.from([250, 183.5, 600]), Float32Array.from([0, 0, 1.5]));
    expect(BUILDING_BYTES).toBe(12);
    expect(p.pos).toBeInstanceOf(Uint16Array);
    expect(p.size).toBeInstanceOf(Uint8Array);
    expect(p.pos.byteLength + p.size.byteLength).toBe(3 * BUILDING_BYTES);
  });

  it('reads back what went in, to the file quantisation', () => {
    const ground = Float32Array.from([250, 183.5, 600]);
    const relief = Float32Array.from([0, 0, 1.5]);
    const p = packBuildings(recs, ground, relief);
    let wrong = 0;
    for (let i = 0; i < 3; i++) {
      const u = unpackBuilding(p, i);
      const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
      if (!(near(u.x, recs.x[i] as number, 1e-6) && near(u.y, recs.y[i] as number, 1e-6))) wrong++;
      if (!(near(u.widthM, recs.widthM[i] as number, 1e-3) && near(u.depthM, recs.depthM[i] as number, 1e-3))) wrong++;
      if (!(near(u.angleDeg, recs.angleDeg[i] as number, 1e-3) && near(u.heightM, recs.heightM[i] as number, 1e-6))) wrong++;
      if (!(near(u.groundM, ground[i] as number, 1 / 32) && near(u.reliefM, relief[i] as number, 0.125))) wrong++;
      if (!(u.seed >= 0 && u.seed < 256 && u.seed === buildingSeed(p.pos[i * 4] as number, p.pos[i * 4 + 1] as number))) wrong++;
    }
    expect(wrong).toBe(0);
  });

  it('keeps the relief inside a byte (63.75 m) and a ground height that is not known as the lowest value', () => {
    const p = packBuildings(recs, Float32Array.from([Number.NaN, 250, 250]), Float32Array.from([0, 500, -3]));
    expect(unpackBuilding(p, 1).reliefM).toBe(63.75);
    expect(unpackBuilding(p, 2).reliefM).toBe(0);
    expect(unpackBuilding(p, 0).groundM).toBe(-100);
  });

  it('gives the same seed to the same place and spreads seeds over the byte', () => {
    expect(buildingSeed(1234, 4321)).toBe(buildingSeed(1234, 4321));
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) seen.add(buildingSeed(i * 7, i * 13 + 5));
    expect(seen.size).toBeGreaterThan(240);
  });
});

describe('buildingAffine', () => {
  it('maps the packed grid position (1/8 pixel) to the world exactly as the terrain frame does', () => {
    const { origin, unitKm } = buildingAffine(frame);
    let off = 0;
    for (const [px, py] of [
      [0, 0],
      [100, 80],
      [50.5, 40.25],
      [3.125, 77.875],
      [99.5, 0.5],
    ] as const) {
      const ll = globalPxToLonLat(meta.originPx.x + px, meta.originPx.y + py, meta.zoom);
      const w = frame.lonLatToWorld(ll.lon, ll.lat);
      const x = origin[0] + unitKm * Math.round(px * 8);
      const z = origin[1] + unitKm * Math.round(py * 8);
      if (!(Math.abs(x - w.x) < 1e-6 && Math.abs(z - w.z) < 1e-6)) off++;
    }
    expect(off).toBe(0);
  });

  it('puts the grid centre at the world origin', () => {
    const { origin, unitKm } = buildingAffine(frame);
    expect(origin[0] + unitKm * (meta.width / 2) * 8).toBeCloseTo(0, 9);
    expect(origin[1] + unitKm * (meta.height / 2) * 8).toBeCloseTo(0, 9);
  });
});

describe('groundAndRelief', () => {
  const W = 100;
  const H = 80;

  it('is flat on level ground', () => {
    const heights = new Float32Array(W * H).fill(200);
    const r = records([{ x: 50, y: 40, w: 30, d: 20, a: 30, h: 8 }]);
    const g = groundAndRelief(r, heights, { width: W, height: H, step: 1, kmPerPx: 0.052 });
    expect(g.groundM[0]).toBeCloseTo(200, 4);
    expect(g.reliefM[0]).toBeCloseTo(0, 4);
  });

  it('lowers the foot to the downhill corner on a slope', () => {
    // 10 m of rise per 52 m cell, climbing eastward.
    const heights = new Float32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) heights[j * W + i] = 100 + i * 10;
    const r = records([{ x: 50.5, y: 40.5, w: 52, d: 20, a: 0, h: 8 }]); // 52 m wide, its long axis east: one cell
    const g = groundAndRelief(r, heights, { width: W, height: H, step: 1, kmPerPx: 0.052 });
    expect(g.groundM[0]).toBeCloseTo(600, 3);
    expect(g.reliefM[0]).toBeCloseTo(5, 1);
  });
});

describe('buildingClass', () => {
  it('calls a large low building a shed, a tall one a tower, a small low one a house, the rest commercial', () => {
    expect(buildingClass(3000, 8)).toBe('shed');
    expect(buildingClass(3000, 30)).toBe('tower');
    expect(buildingClass(120, 4)).toBe('house');
    expect(buildingClass(600, 12)).toBe('commercial');
    expect(buildingClass(120, 25)).toBe('tower');
    expect(buildingClass(120, 12)).toBe('commercial');
  });

  it('has a palette of colours inside 0..1 for each class, with a roof and a wall for each tone', () => {
    let bad = 0;
    for (const cls of ['house', 'shed', 'commercial', 'tower'] as const) {
      const p = BUILDING_PALETTE[cls];
      if (p.roof.length !== BUILDING_PALETTE_TONES || p.wall.length !== BUILDING_PALETTE_TONES) bad++;
      for (const c of [...p.roof, ...p.wall]) for (const v of c) if (!(v >= 0 && v <= 1)) bad++;
    }
    expect(bad).toBe(0);
  });

  it('keeps roofs of houses darker than roofs of sheds, on average', () => {
    const mean = (list: readonly (readonly number[])[]) => list.reduce((s, c) => s + (c[0]! + c[1]! + c[2]!) / 3, 0) / list.length;
    expect(mean(BUILDING_PALETTE.house.roof)).toBeLessThan(mean(BUILDING_PALETTE.shed.roof) - 0.15);
  });
});

describe('the size fade', () => {
  it('is 0 at the lower limit (2 to 3 px) and under, 1 from the upper limit up, and rises in between', () => {
    expect(BUILDING_FADE_TO_PX).toBeGreaterThanOrEqual(2);
    expect(BUILDING_FADE_TO_PX).toBeLessThanOrEqual(3);
    expect(BUILDING_FADE_FROM_PX).toBeGreaterThan(BUILDING_FADE_TO_PX);
    expect(BUILDING_FADE_FROM_PX).toBeLessThanOrEqual(5);
    expect(buildingFade(0)).toBe(0);
    expect(buildingFade(BUILDING_FADE_TO_PX)).toBe(0);
    expect(buildingFade(BUILDING_FADE_FROM_PX)).toBe(1);
    expect(buildingFade(50)).toBe(1);
    let bad = 0;
    let previous = 0;
    for (let px = 0; px <= 6; px += 0.05) {
      const f = buildingFade(px);
      if (!(f >= previous && f >= 0 && f <= 1)) bad++;
      previous = f;
    }
    expect(bad).toBe(0);
  });

  it('has a join size between the two limits where the faded building is drawn one pixel big', () => {
    expect(BUILDING_JOIN_PX).toBeGreaterThan(BUILDING_FADE_TO_PX);
    expect(BUILDING_JOIN_PX).toBeLessThan(BUILDING_FADE_FROM_PX);
    expect(BUILDING_JOIN_PX * buildingFade(BUILDING_JOIN_PX)).toBeCloseTo(1, 6);
  });

  it('measures the larger of the width and the stretched height', () => {
    // 100 m at 10 km on a 1000 px per radian screen is 10 px.
    expect(projectedPx(100, 10, 1000)).toBeCloseTo(10, 9);
  });
});

describe('nearestViewDistanceKm', () => {
  it('is the distance itself when the camera looks straight down', () => {
    expect(nearestViewDistanceKm(20, Math.PI / 2, 40)).toBeCloseTo(20 * Math.sin(Math.PI / 2), 9);
  });

  it('is shorter than the distance to the target for a tilted view, and never longer', () => {
    let bad = 0;
    for (let deg = 5; deg <= 90; deg += 5) {
      const near = nearestViewDistanceKm(20, (deg * Math.PI) / 180, 40);
      if (!(near > 0 && near <= 20)) bad++;
    }
    expect(bad).toBe(0);
    expect(nearestViewDistanceKm(20, (30 * Math.PI) / 180, 40)).toBeLessThan(15);
  });

  it('grows with the distance', () => {
    expect(nearestViewDistanceKm(40, 0.5, 40)).toBeGreaterThan(nearestViewDistanceKm(10, 0.5, 40));
  });
});

describe('buildingPrefixCount', () => {
  const heightFactor = structureExaggeration(EXAGGERATION_DEFAULT);
  const tails = tailSizesM(real, counts, heightFactor);
  const at = (km: number) => buildingPrefixCount(km, PHONE_PX_PER_RAD, counts, tails);

  // 90,142: the 90,154 boxes less the 12 under the modelled Duluth International buildings (scripts/build-buildings.mjs).
  it('reads the real sidecar: 2,000, 10,000, 30,000 and all 90,142', () => {
    expect(counts).toEqual([2000, 10000, 30000, 90142]);
    expect(tails.length).toBe(counts.length - 1);
  });

  it('draws every record when the camera is close, and never none', () => {
    expect(at(0.2)).toBe(counts.at(-1));
    expect(at(2)).toBe(counts.at(-1));
    expect(at(1e6)).toBe(counts[0]);
    expect(at(1e6)).toBeGreaterThan(0);
  });

  it('draws fewer or equally many records as the camera gets farther', () => {
    let bad = 0;
    let previous = Infinity;
    for (let km = 0.1; km <= 200; km *= 1.03) {
      const n = at(km);
      if (!(n <= previous && n >= 1 && counts.includes(n))) bad++;
      previous = n;
    }
    expect(bad).toBe(0);
  });

  it('does not make a screen with more pixels per radian draw fewer buildings at the same distance', () => {
    const bigger = buildingPrefixCount(20, PHONE_PX_PER_RAD * 2, counts, tails);
    expect(bigger).toBeGreaterThanOrEqual(at(20));
  });

  it('falls back to all records for a sidecar with one entry, and to the whole file with none', () => {
    expect(buildingPrefixCount(50, 1000, [90154], new Float32Array(0))).toBe(90154);
    expect(buildingPrefixCount(50, 1000, [], new Float32Array(0))).toBe(0);
  });

  it('adds buildings that are not visible yet: at each switch distance almost none of the added records is over one drawn pixel', () => {
    let tooBig = 0;
    let added = 0;
    for (let k = 0; k + 1 < counts.length; k++) {
      // The nearest distance at which the smaller prefix is still used: just under it, the larger one takes over.
      let lo = 0.1;
      let hi = 400;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (at(mid) <= (counts[k] as number)) hi = mid;
        else lo = mid;
      }
      const km = hi;
      for (let i = counts[k] as number; i < (counts[k + 1] as number); i++) {
        const size = Math.max(real.widthM[i] as number, (real.heightM[i] as number) * heightFactor);
        if (projectedPx(size, km, PHONE_PX_PER_RAD) > BUILDING_JOIN_PX) tooBig++;
        added++;
      }
    }
    expect(added).toBeGreaterThan(80000);
    // The tail percentile is 99.5 %: about 1 % of the added records (measured 855 of 88,154) can be a speck of 1 to 3 px at the moment they join.
    expect(tooBig / added).toBeLessThan(0.015);
  });
});

describe('BuildingLayer', () => {
  const heights = new Float32Array(meta.width * meta.height).fill(200);
  const recs = records([
    { x: 50, y: 40, w: 40, d: 20, a: 10, h: 12 },
    { x: 20, y: 30, w: 12, d: 9, a: 100, h: 5 },
    { x: 70, y: 60, w: 30, d: 30, a: 170, h: 25 },
  ]);
  const layer = new BuildingLayer(frame, heights, 1, recs, [2, 3]);

  it('is one mesh with one instanced geometry: one draw call, 10 triangles per building', () => {
    expect(layer.group.children).toHaveLength(1);
    const mesh = layer.group.children[0];
    expect(mesh).toBeInstanceOf(Mesh);
    expect(layer.mesh.geometry).toBeInstanceOf(InstancedBufferGeometry);
    expect(layer.mesh.geometry.index?.count).toBe(30);
    expect(layer.stats.drawCalls).toBe(1);
    expect(layer.stats.bytesPerBuilding).toBe(12);
    expect(layer.stats.shown).toBe(3);
    expect(layer.stats.triangles).toBe(30);
  });

  it('is opaque with depth test and write, never culled by its (unknown) bounds, and carries the shader marker', () => {
    expect(layer.material.transparent).toBe(false);
    expect(layer.material.depthTest).toBe(true);
    expect(layer.material.depthWrite).toBe(true);
    expect(layer.mesh.frustumCulled).toBe(false);
    expect(layer.material.vertexShader).toContain(BUILDING_SHADER_MARKER);
  });

  it('draws a prefix of its records from the camera pose, and all of them when it is close', () => {
    layer.setPixelsPerRadian(PHONE_PX_PER_RAD);
    layer.setView(0.5, Math.PI / 4, 40);
    expect(layer.stats.shown).toBe(3);
    layer.setView(5000, Math.PI / 4, 40);
    expect(layer.stats.shown).toBe(2);
    expect(layer.stats.shown).toBeGreaterThan(0);
  });

  it('can be switched off and follows the exaggeration with two uniforms', () => {
    layer.setVisible(false);
    expect(layer.group.visible).toBe(false);
    layer.setVisible(true);
    layer.setExaggeration(5);
    expect(layer.uniforms.uExag.value).toBe(5);
    expect(layer.uniforms.uStructExag.value).toBe(structureExaggeration(5));
    layer.setExaggeration(1);
    expect(layer.uniforms.uStructExag.value).toBe(1);
  });
});
