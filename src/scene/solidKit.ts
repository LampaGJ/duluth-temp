/**
 * A tiny kit for unlit, face-shaded solids: boxes along a segment ("beams"), as plain triangles with a baked colour per face. The
 * shade is the hillshade sun's (`lightDirection` in `trees.ts`): `AMBIENT + (1 - AMBIENT) max(0, n . L)`, darker still for faces
 * that look down, so an underside reads dark without any light in the scene. Pure; positions are whatever units the caller uses.
 */

export type Vec3 = [number, number, number];

/** The share of a face's colour it keeps facing away from the sun. */
export const SOLID_AMBIENT = 0.58;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** `#rrggbb` in sRGB to linear RGB 0..1, the colour space three's vertex colours are in. */
export function srgbHexToLinear(hex: string): Vec3 {
  const v = Number.parseInt(hex.replace('#', ''), 16);
  return [toLinear(((v >> 16) & 255) / 255), toLinear(((v >> 8) & 255) / 255), toLinear((v & 255) / 255)];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Brightness of a face with unit normal `n` (y up) under the sun `sun` (unit, toward the sun). */
export function faceShade(n: Vec3, sun: Vec3): number {
  const lit = SOLID_AMBIENT + (1 - SOLID_AMBIENT) * Math.max(0, dot(n, sun));
  return n[1] < 0 ? lit * (1 + 0.55 * n[1]) : lit;
}

export class SolidSink {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  /**
   * Per vertex, the y of its base (same units): the ground or water under the structure, which takes the full vertical exaggeration;
   * the shader scales only `y - base` by the milder structure factor. A vertex added without a base is its own base.
   */
  readonly bases: number[] = [];
  private readonly sun: Vec3;

  constructor(sun: Vec3) {
    this.sun = norm(sun);
  }

  get triangleCount(): number {
    return this.positions.length / 9;
  }

  /** A flat quad a-b-c-d, its normal turned away from `inside`, shaded. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, rgb: Vec3, inside: Vec3, base?: readonly [number, number, number, number]): void {
    let n = norm(cross(sub(b, a), sub(d, a)));
    const centre: Vec3 = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4, (a[2] + b[2] + c[2] + d[2]) / 4];
    if (dot(n, sub(centre, inside)) < 0) n = [-n[0], -n[1], -n[2]];
    const s = faceShade(n, this.sun);
    const col = [rgb[0] * s, rgb[1] * s, rgb[2] * s];
    const pts = [a, b, c, a, c, d];
    const order = [0, 1, 2, 0, 2, 3];
    for (let k = 0; k < 6; k++) {
      const p = pts[k] as Vec3;
      this.positions.push(p[0], p[1], p[2]);
      this.colors.push(col[0] as number, col[1] as number, col[2] as number);
      this.bases.push(base ? (base[order[k] as number] as number) : p[1]);
    }
  }

  /** Eight corners: four round end a, then four round end b, in the same turning order. `caps` closes the two ends. */
  hexahedron(c: readonly Vec3[], rgb: Vec3, caps: boolean, base?: number | readonly number[]): void {
    const k = (i: number) => c[i] as Vec3;
    const bs = base === undefined ? undefined : typeof base === 'number' ? new Array<number>(8).fill(base) : base;
    const q = (...ix: [number, number, number, number]): [number, number, number, number] | undefined =>
      bs ? [bs[ix[0]] as number, bs[ix[1]] as number, bs[ix[2]] as number, bs[ix[3]] as number] : undefined;
    const inside: Vec3 = [0, 0, 0];
    for (const p of c) {
      inside[0] += p[0] / 8;
      inside[1] += p[1] / 8;
      inside[2] += p[2] / 8;
    }
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(k(i), k(j), k(j + 4), k(i + 4), rgb, inside, q(i, j, j + 4, i + 4));
    }
    if (caps) {
      this.quad(k(0), k(3), k(2), k(1), rgb, inside, q(0, 3, 2, 1));
      this.quad(k(4), k(5), k(6), k(7), rgb, inside, q(4, 5, 6, 7));
    }
  }

  /**
   * A box from a to b (y up): `w` across horizontally, `h` across the other way (vertical for a level beam). A vertical beam takes
   * its width along x.
   */
  beam(a: Vec3, b: Vec3, w: number, h: number, rgb: Vec3, caps: boolean, base?: number | readonly number[]): void {
    this.hexahedron(beamCorners(a, b, w, h), rgb, caps, base);
  }
}

/**
 * One triangle a-b-c added to `sink`, its normal turned away from `inside` and shaded under `sun` (unit or not; pass the sink's own sun
 * so it matches its quads). `base` gives each corner's base as in `SolidSink.quad`; a corner without one is its own base.
 */
export function addTriangle(sink: SolidSink, sun: Vec3, a: Vec3, b: Vec3, c: Vec3, rgb: Vec3, inside: Vec3, base?: readonly [number, number, number]): void {
  let n = norm(cross(sub(b, a), sub(c, a)));
  const centre: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
  if (dot(n, sub(centre, inside)) < 0) n = [-n[0], -n[1], -n[2]];
  const s = faceShade(n, norm(sun));
  const pts = [a, b, c];
  for (let k = 0; k < 3; k++) {
    const p = pts[k] as Vec3;
    sink.positions.push(p[0], p[1], p[2]);
    sink.colors.push(rgb[0] * s, rgb[1] * s, rgb[2] * s);
    sink.bases.push(base ? (base[k] as number) : p[1]);
  }
}

/** The eight corners of a box beam from a to b (y up), as `SolidSink.beam` builds it. */
export function beamCorners(a: Vec3, b: Vec3, w: number, h: number): Vec3[] {
  const dir = norm(sub(b, a));
  const flat = Math.hypot(dir[0], dir[2]);
  let s1: Vec3;
  if (flat < 1e-6) s1 = [1, 0, 0];
  else s1 = [-dir[2] / flat, 0, dir[0] / flat];
  let s2 = norm(cross(dir, s1));
  if (s2[1] < 0 || (Math.abs(s2[1]) < 1e-9 && flat < 1e-6)) s2 = [-s2[0], -s2[1], -s2[2]];
  const out: Vec3[] = [];
  for (const p of [a, b]) {
    for (const [i, j] of [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ] as const) {
      out.push([p[0] + (s1[0] * i * w) / 2 + (s2[0] * j * h) / 2, p[1] + (s1[1] * i * w) / 2 + (s2[1] * j * h) / 2, p[2] + (s1[2] * i * w) / 2 + (s2[2] * j * h) / 2]);
    }
  }
  return out;
}
