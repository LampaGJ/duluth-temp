/**
 * Neighborhood names lying on the ground: one strip mesh per neighborhood, draped over the drawn terrain surface and turned along
 * the neighborhood's long axis. They never turn toward the camera. Each label's text is drawn into its own canvas texture: the name
 * in capitals, and a smaller second line with the average in the current unit. Not pickable.
 */

import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';
import type { TerrainFrame } from '../geo';
import type { Unit } from '../ui/format';
import { AVG_SCALE, LINE_GAP, atlasUv, buildLabelStrip, packAtlas, type AtlasRect, hoodLabelSize, hoodLabelText, meshHeightM, stripSegments } from './hoods';
import { NEIGHBORHOOD_QUANTUM, type Neighborhood, type NeighborhoodMean } from './neighborhoodData';

/** Lift above the drawn surface, km before the vertical exaggeration (5x makes 15 m). */
export const LABEL_LIFT_KM = 0.003;
/** Canvas pixels per capital letter of the name. */
const LETTER_PX = 40;
/** Labels are a little see-through, so the value labels and the ground stay readable around them. */
const LABEL_OPACITY = 0.9;
/** Drawn after the ground and the trees, before the selected-point marker; the value labels are HTML above the canvas. */
export const LABEL_RENDER_ORDER = 5;
const FONT = 'system-ui, -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif';

interface LabelEntry {
  id: number;
  nameLines: string[];
  /** Its rectangle in the atlas, pixels. */
  rect: AtlasRect;
  avgLine: string | null | undefined;
}

/** Largest atlas side, pixels. */
const ATLAS_MAX = 2048;

export class HoodLabelLayer {
  readonly group = new Group();
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly entries: LabelEntry[] = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  /** Canvas pixels per capital letter, after any shrinking needed to fit the atlas. */
  private readonly letterPx: number;
  /** Triangles of all strips, for the report. */
  readonly triangles: number;

  constructor(frame: TerrainFrame, heights: Float32Array, meshStep: number, neighborhoods: readonly Neighborhood[], anisotropy: number) {
    const { width, height } = frame.meta;
    const groundKm = (x: number, z: number) => meshHeightM(heights, width, height, meshStep, x / frame.kmPerPx + width / 2, z / frame.kmPerPx + height / 2) / 1000;
    const sizes = neighborhoods.map((n) => hoodLabelSize(n.label, n.lengthKm, n.widthKm));
    // Pack at the full letter size, shrinking until every label fits one atlas of at most ATLAS_MAX a side.
    let letterPx = LETTER_PX;
    let packed = null as ReturnType<typeof packAtlas>;
    for (;;) {
      const px = letterPx;
      packed = packAtlas(
        sizes.map((sz) => ({ w: Math.max(8, Math.round((sz.widthKm / sz.letterKm) * px)), h: Math.max(8, Math.round((sz.heightKm / sz.letterKm) * px)) })),
        ATLAS_MAX,
      );
      if (packed || letterPx <= 12) break;
      letterPx = Math.floor(letterPx * 0.85);
    }
    if (!packed) throw new Error('the neighborhood names do not fit one texture');
    this.letterPx = letterPx;
    this.canvas = document.createElement('canvas');
    this.canvas.width = packed.width;
    this.canvas.height = packed.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available to draw the neighborhood names');
    this.ctx = ctx;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = anisotropy;

    // One geometry: every strip, its UVs moved into its atlas rectangle.
    const pos: Float32Array[] = [];
    const uvs: Float32Array[] = [];
    const idx: Uint32Array[] = [];
    let base = 0;
    let tris = 0;
    neighborhoods.forEach((n, i) => {
      const size = sizes[i] as (typeof sizes)[number];
      const rect = (packed as NonNullable<typeof packed>).rects[i] as AtlasRect;
      const cx = (n.anchor.x / NEIGHBORHOOD_QUANTUM - width / 2) * frame.kmPerPx;
      const cz = (n.anchor.y / NEIGHBORHOOD_QUANTUM - height / 2) * frame.kmPerPx;
      const segs = stripSegments(size.widthKm, size.heightKm, frame.kmPerPx);
      const strip = buildLabelStrip({ cx, cz, angleDeg: n.angleDeg, widthKm: size.widthKm, heightKm: size.heightKm, ...segs, groundKm, liftKm: LABEL_LIFT_KM });
      for (let k = 0; k < strip.uvs.length; k += 2) {
        const [u, v] = atlasUv(rect, this.canvas.width, this.canvas.height, strip.uvs[k] as number, strip.uvs[k + 1] as number);
        strip.uvs[k] = u;
        strip.uvs[k + 1] = v;
      }
      const shifted = strip.index.map((v) => v + base);
      pos.push(strip.positions);
      uvs.push(strip.uvs);
      idx.push(shifted);
      base += strip.positions.length / 3;
      tris += strip.index.length / 3;
      this.entries.push({ id: n.id, nameLines: size.nameLines, rect, avgLine: undefined });
    });
    const join = <T extends Float32Array | Uint32Array>(parts: T[], make: (n: number) => T): T => {
      const out = make(parts.reduce((s2, p) => s2 + p.length, 0));
      let o = 0;
      for (const p of parts) {
        out.set(p, o);
        o += p.length;
      }
      return out;
    };
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(join(pos, (k) => new Float32Array(k)), 3));
    geometry.setAttribute('uv', new BufferAttribute(join(uvs, (k) => new Float32Array(k)), 2));
    geometry.setIndex(new BufferAttribute(join(idx, (k) => new Uint32Array(k)), 1));
    geometry.computeBoundingSphere();
    this.triangles = tris;

    const material = new MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      opacity: LABEL_OPACITY,
      depthTest: true,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    // One pass: three draws a transparent double-sided material twice (back faces, then front) unless told not to.
    material.forceSinglePass = true;
    this.mesh = new Mesh(geometry, material);
    this.mesh.renderOrder = LABEL_RENDER_ORDER;
    this.mesh.raycast = () => {}; // never picked, never in the way of the terrain or a station
    this.group.add(this.mesh);
  }

  /** Write each label's average line in the unit; only a label whose text changed is redrawn, in its own atlas rectangle. */
  setAverages(means: readonly NeighborhoodMean[], unit: Unit): void {
    const byId = new Map(means.map((m) => [m.id, m.meanC]));
    let changed = false;
    for (const e of this.entries) {
      const text = hoodLabelText(e.nameLines, byId.get(e.id) ?? null, unit);
      if (text.avgLine === e.avgLine) continue;
      e.avgLine = text.avgLine;
      draw(this.ctx, e.rect, this.letterPx, text.nameLines, text.avgLine);
      changed = true;
    }
    if (changed) this.texture.needsUpdate = true;
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** Atlas size and bytes, for the report. */
  get atlas(): { width: number; height: number; bytes: number } {
    return { width: this.canvas.width, height: this.canvas.height, bytes: this.canvas.width * this.canvas.height * 4 };
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}

/** Light bold capitals with a dark halo; the name lines, then the smaller average line. */
function draw(ctx: CanvasRenderingContext2D, rect: AtlasRect, letterPx: number, nameLines: readonly string[], avgLine: string | null): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const rows: { text: string; px: number; y: number }[] = [];
  const lineH = letterPx * LINE_GAP;
  nameLines.forEach((t, i) => rows.push({ text: t, px: letterPx, y: rect.y + lineH * (i + 0.5) }));
  if (avgLine) rows.push({ text: avgLine, px: letterPx * AVG_SCALE, y: rect.y + lineH * nameLines.length + lineH * AVG_SCALE * 0.5 });
  for (const r of rows) {
    // Capitals are about 0.72 of the font size: size the font so a capital is r.px tall.
    const fontPx = r.px / 0.72;
    ctx.font = `800 ${fontPx.toFixed(1)}px ${FONT}`;
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${(fontPx * 0.12).toFixed(1)}px`;
    const halo = fontPx * 0.2;
    const room = rect.w - halo * 2;
    const w = ctx.measureText(r.text).width;
    const sx = w > room ? room / w : 1;
    ctx.setTransform(sx, 0, 0, 1, rect.x + rect.w / 2, r.y);
    ctx.strokeStyle = 'rgba(8, 12, 16, 0.85)';
    ctx.lineWidth = halo;
    ctx.strokeText(r.text, 0, 0);
    ctx.fillStyle = '#f6f8fa';
    ctx.fillText(r.text, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  ctx.restore();
}
