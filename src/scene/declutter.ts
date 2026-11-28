/** Greedy label declutter. Pure: positions in, the set of labels to keep out. */

/** Default box: a bare value such as `45\u00b0` at rest. Stations pass their own size (see labelBox.ts); place names are wider. */
export const LABEL_W = 32;
export const LABEL_H = 18;

export interface LabelCandidate {
  id: string;
  /** Screen-space centre of the label box, px. */
  x: number;
  y: number;
  /** Lower wins. See {@link labelRank}. */
  rank: number;
  /** Breaks rank ties; lower wins (use the reading's age in minutes). */
  tieBreak: number;
  /** Box size; defaults to {@link LABEL_W} x {@link LABEL_H}. */
  w?: number;
  h?: number;
  /** False when the anchor is behind the camera or off-screen. */
  onScreen?: boolean;
}

/**
 * Keep labels in priority order, dropping any whose box overlaps one already
 * kept. Boxes that only touch do not overlap. Equal priority keeps input order.
 */
export function declutter(candidates: readonly LabelCandidate[]): Set<string> {
  const order = candidates
    .map((c, index) => ({ c, index }))
    .filter(({ c }) => c.onScreen !== false)
    .sort((a, b) => a.c.rank - b.c.rank || a.c.tieBreak - b.c.tieBreak || a.index - b.index);

  const kept = new Set<string>();
  const boxes: { l: number; r: number; t: number; b: number }[] = [];
  for (const { c } of order) {
    const hw = (c.w ?? LABEL_W) / 2;
    const hh = (c.h ?? LABEL_H) / 2;
    const box = { l: c.x - hw, r: c.x + hw, t: c.y - hh, b: c.y + hh };
    const hit = boxes.some((k) => box.l < k.r && box.r > k.l && box.t < k.b && box.b > k.t);
    if (hit) continue;
    boxes.push(box);
    kept.add(c.id);
  }
  return kept;
}

export const RANK_SELECTED = 0;
export const RANK_HOVERED = 1;
export const RANK_AGENCY_AIR = 2;
export const RANK_RESEARCH = 3;
export const RANK_CITIZEN_AIR = 4;
export const RANK_WATER = 5;
export const RANK_PLACE = 9;

/** Priority: selected, hovered, agency air, research, citizen air, water. */
export function labelRank(
  station: { operator: 'government' | 'citizen' | 'research'; headline: { kind: string } },
  selected: boolean,
  hovered: boolean,
): number {
  if (selected) return RANK_SELECTED;
  if (hovered) return RANK_HOVERED;
  if (station.headline.kind !== 'air') return RANK_WATER;
  if (station.operator === 'government') return RANK_AGENCY_AIR;
  if (station.operator === 'research') return RANK_RESEARCH;
  return RANK_CITIZEN_AIR;
}
