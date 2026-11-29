/**
 * Neighborhood names lying on the ground: one strip mesh per neighborhood, draped over the drawn terrain surface and turned along
 * the neighborhood's long axis. They never turn toward the camera. Each label's text is drawn into its own canvas texture: the name
 * in capitals, and a smaller second line with the average in the current unit. Not pickable.
 */

import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';
import type { TerrainFrame } from '../geo';
import type { Unit } from '../ui/format';
import { AVG_SCALE, LINE_GAP, buildLabelStrip, hoodLabelSize, hoodLabelText, meshHeightM, stripSegments } from './hoods';
import { NEIGHBORHOOD_QUANTUM, type Neighborhood, type NeighborhoodMean } from './neighborhoodData';

/** Lift above the drawn surface, km before the vertical exaggeration (5x makes 15 m). */
export const LABEL_LIFT_KM = 0.003;
/** Canvas pixels per capital letter of the name. */
const LETTER_PX = 72;
/** Drawn after the ground and the trees, before the selected-point marker; the value labels are HTML above the canvas. */
export const LABEL_RENDER_ORDER = 5;
const FONT = 'system-ui, -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif';

interface LabelEntry {
  id: number;
  nameLines: string[];
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: CanvasTexture;
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  avgLine: string | null | undefined;
}

export class HoodLabelLayer {
  readonly group = new Group();
  private readonly entries: LabelEntry[] = [];
  /** Triangles of all strips, for the report. */
  readonly triangles: number;

  constructor(frame: TerrainFrame, heights: Float32Array, meshStep: number, neighborhoods: readonly Neighborhood[], anisotropy: number) {
    const { width, height } = frame.meta;
    const groundKm = (x: number, z: number) => meshHeightM(heights, width, height, meshStep, x / frame.kmPerPx + width / 2, z / frame.kmPerPx + height / 2) / 1000;
    let tris = 0;
    for (const n of neighborhoods) {
      const size = hoodLabelSize(n.label, n.lengthKm, n.widthKm);
      const cx = (n.anchor.x / NEIGHBORHOOD_QUANTUM - width / 2) * frame.kmPerPx;
      const cz = (n.anchor.y / NEIGHBORHOOD_QUANTUM - height / 2) * frame.kmPerPx;
      const segs = stripSegments(size.widthKm, size.heightKm, frame.kmPerPx);
      const strip = buildLabelStrip({ cx, cz, angleDeg: n.angleDeg, widthKm: size.widthKm, heightKm: size.heightKm, ...segs, groundKm, liftKm: LABEL_LIFT_KM });
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(strip.positions, 3));
      geometry.setAttribute('uv', new BufferAttribute(strip.uvs, 2));
      geometry.setIndex(new BufferAttribute(strip.index, 1));
      geometry.computeBoundingSphere();
      tris += strip.index.length / 3;

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(16, Math.round((size.widthKm / size.letterKm) * LETTER_PX));
      canvas.height = Math.max(16, Math.round((size.heightKm / size.letterKm) * LETTER_PX));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas is not available to draw the neighborhood names');
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = anisotropy;
      const material = new MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      });
      // One pass: three draws a transparent double-sided material twice (back faces, then front) unless told not to.
      material.forceSinglePass = true;
      const mesh = new Mesh(geometry, material);
      mesh.renderOrder = LABEL_RENDER_ORDER;
      mesh.raycast = () => {}; // never picked, never in the way of the terrain or a station
      this.group.add(mesh);
      this.entries.push({ id: n.id, nameLines: size.nameLines, canvas, ctx, texture, mesh, avgLine: undefined });
    }
    this.triangles = tris;
  }

  /** Write each label's average line in the unit; a label is redrawn only when its text changes. */
  setAverages(means: readonly NeighborhoodMean[], unit: Unit): void {
    const byId = new Map(means.map((m) => [m.id, m.meanC]));
    for (const e of this.entries) {
      const text = hoodLabelText(e.nameLines, byId.get(e.id) ?? null, unit);
      if (text.avgLine === e.avgLine) continue;
      e.avgLine = text.avgLine;
      draw(e, text.nameLines, text.avgLine);
    }
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** Canvas texture bytes, for the report. */
  get textureBytes(): number {
    return this.entries.reduce((sum, e) => sum + e.canvas.width * e.canvas.height * 4, 0);
  }

  dispose(): void {
    for (const e of this.entries) {
      e.mesh.geometry.dispose();
      e.mesh.material.dispose();
      e.texture.dispose();
    }
  }
}

/** Light bold capitals with a dark halo; the name lines, then the smaller average line. */
function draw(e: LabelEntry, nameLines: readonly string[], avgLine: string | null): void {
  const { ctx, canvas } = e;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const rows: { text: string; px: number; y: number }[] = [];
  const lineH = LETTER_PX * LINE_GAP;
  nameLines.forEach((t, i) => rows.push({ text: t, px: LETTER_PX, y: lineH * (i + 0.5) }));
  if (avgLine) rows.push({ text: avgLine, px: LETTER_PX * AVG_SCALE, y: lineH * nameLines.length + lineH * AVG_SCALE * 0.5 });
  for (const r of rows) {
    // Capitals are about 0.72 of the font size: size the font so a capital is r.px tall.
    const fontPx = r.px / 0.72;
    ctx.font = `800 ${fontPx.toFixed(1)}px ${FONT}`;
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${(fontPx * 0.12).toFixed(1)}px`;
    const halo = fontPx * 0.15;
    const room = canvas.width - halo * 2;
    const w = ctx.measureText(r.text).width;
    const sx = w > room ? room / w : 1;
    ctx.setTransform(sx, 0, 0, 1, canvas.width / 2, r.y);
    ctx.strokeStyle = 'rgba(8, 12, 16, 0.78)';
    ctx.lineWidth = halo;
    ctx.strokeText(r.text, 0, 0);
    ctx.fillStyle = '#f6f8fa';
    ctx.fillText(r.text, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  e.texture.needsUpdate = true;
}
