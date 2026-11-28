/**
 * Pure geometry for the value labels: the text a label shows, the box it takes on screen
 * (for the declutter pass) and the hit test over those boxes. No DOM, no three.js.
 */

/** Font size of a value at rest, CSS px. Keep in step with `.value` in style.css. */
export const VALUE_FONT_PX = 14;
/** Font size of the selected or hovered value, CSS px. Keep in step with `.value.is-selected` in style.css. */
export const ACTIVE_FONT_PX = 18;

/** Breathing room added to each side of the measured text: the outline plus a little air. */
const BOX_PAD_PX = 3;

/** Smallest hit target for a value, CSS px: comfortable for a fingertip. */
export const MIN_HIT_W = 32;
export const MIN_HIT_H = 28;

export interface ValueSpec {
  variant: 'agency' | 'citizen' | 'water';
  /** The temperature text, e.g. `38°`. The label adds the `≈` prefix or `?` suffix itself. */
  text: string;
  suspect?: boolean;
}

/** `38°`, `≈ 38°` for water, `38°?` for a suspect air reading. Water wins over suspect. */
export function valueLabelText(spec: ValueSpec): string {
  if (spec.variant === 'water') return `≈ ${spec.text}`;
  return spec.suspect ? `${spec.text}?` : spec.text;
}

/** Width of one glyph in em, for a bold system sans with tabular digits. An estimate, not a measurement. */
function glyphEm(ch: string): number {
  if (ch >= '0' && ch <= '9') return 0.62;
  switch (ch) {
    case '°':
      return 0.46;
    case '−':
    case '≈':
      return 0.62;
    case '?':
      return 0.56;
    case ' ':
      return 0.28;
    case '.':
      return 0.3;
    default:
      return 0.62;
  }
}

/** Estimated width of `text` set at `fontPx`, CSS px. */
export function textWidthPx(text: string, fontPx: number): number {
  let em = 0;
  for (const ch of text) em += glyphEm(ch);
  return em * fontPx;
}

/** The on-screen box of a value label: its text plus the outline and a little air. Whole pixels. */
export function labelBoxSize(text: string, fontPx: number = VALUE_FONT_PX): { w: number; h: number } {
  return {
    w: Math.ceil(textWidthPx(text, fontPx)) + 2 * BOX_PAD_PX,
    h: Math.ceil(fontPx * 1.15) + 2,
  };
}

export interface PickBox {
  id: string;
  /** Screen-space centre, px. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The label under a screen point. Each box counts as at least `minW` x `minH` (a fingertip-sized target);
 * a larger box is not shrunk. Where targets overlap, the nearest centre wins, then the earlier box.
 */
export function pickLabel(boxes: readonly PickBox[], sx: number, sy: number, minW = MIN_HIT_W, minH = MIN_HIT_H): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const b of boxes) {
    const hw = Math.max(b.w, minW) / 2;
    const hh = Math.max(b.h, minH) / 2;
    const dx = Math.abs(sx - b.x);
    const dy = Math.abs(sy - b.y);
    if (dx > hw || dy > hh) continue;
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      bestD = d;
      best = b.id;
    }
  }
  return best;
}
