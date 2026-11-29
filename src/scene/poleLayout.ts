/**
 * Height tiers for the neighborhood flag poles (issue #41): areas whose flags can reach each other stand on poles of different
 * tiers, so a cloth does not cut through, or cover, its neighbour's. A pure, deterministic function of the areas' anchors and cloth
 * lengths: no randomness, no clock, and the same tiers whatever order the list arrives in (the areas are put in a stable order
 * first). It takes any list: any count, number or string ids.
 *
 * A flag streams downwind of its pole and the wind turns, so a cloth may point in any direction in plan: two flags can meet when
 * their anchors are nearer than the two cloth lengths together. Such areas conflict, and a conflicting pair at one height costs
 * a great deal, more the closer the two are. So a free tier is taken first, and when all `MAX_POLE_TIERS` tiers are held (a
 * crowd of more than four mutual conflicts) the pair left sharing a tier is the farthest apart the layout can find. The layout
 * starts from several fixed assignments, improves each by moving one area or swapping two neighbours while the total falls, and
 * keeps the cheapest.
 *
 * With a `view` (the start view), the height is the tier plus the ground under the pole (`baseKm`), so a flag on lower ground
 * on a higher tier is not counted clear of a neighbour it ends up level with; and two smaller costs are added, for pairs of
 * cloths overlapping on screen and for two temperatures colliding there, in a flat model of that view. These choose among the
 * layouts that keep the conflicts apart, so a tier is also picked for how the flags read from where the map opens.
 *
 * The caller turns a tier into a height: one tier is one cloth height plus a gap, in cloth units (`tierRise` in hoodSigns.ts),
 * so the separation holds at every zoom.
 */

/** The most tiers: tier 0 is the lowest pole, tier 3 the tallest. More would make a pole absurdly tall. */
export const MAX_POLE_TIERS = 4;

/** An area's pole site: the anchor (world km), the cloth's length in km at the largest scale the start view reaches, and an optional rank. */
export interface PoleSite {
  id: number | string;
  x: number;
  z: number;
  /** The cloth's length (the hoist to the fly edge), km, at its largest scale. Its reach, in any direction. */
  lengthKm: number;
  /** Lower ranks get lower tiers when the areas conflict (for example the nearer to the start camera, or the lower ground). Default 0. */
  rank?: number;
  /** The pole base's height, km as drawn (ground times the vertical exaggeration); it shifts the flag on screen under a `view`. Default 0. */
  baseKm?: number;
}

/**
 * The start view in a flat (orthographic) model: the camera looks along `bearingDeg` (0 is north) down `elevationDeg` below the
 * horizon; a cloth is `clothHeightKm` tall at its largest scale, and one tier raises a pole by `tierStepKm` at that scale.
 */
export interface PoleView {
  bearingDeg: number;
  elevationDeg: number;
  clothHeightKm: number;
  tierStepKm: number;
  /** The box a temperature takes on screen, in km at the same scale as the cloth. */
  labelKm: { w: number; h: number };
}

/** What a conflicting pair sharing a tier costs at the same spot (falling to 0 at the reach), against 1 for cloths overlapping fully on screen, and for two temperatures. */
/**
 * Any conflict on one tier costs this at least, however far apart the pair is: far more than the height of a tier
 * (`HEIGHT_COST`) and more than the screen costs an area usually piles up, so a conflict is left on one tier only where the cap
 * forces it. The weights below were tuned on the real areas at the phone and desktop start views, over the full list and lists
 * with areas removed; raising `PLAN_BASE` further changes nothing there.
 */
const PLAN_BASE = 200;
const PLAN_WEIGHT = 3500;
const SCREEN_WEIGHT = 4;
const LABEL_WEIGHT = 150;
/** What one tier of height costs: enough to leave an area low when nothing else differs. */
const HEIGHT_COST = 0.02;
/** A start that places each area greedily rather than on a fixed tier. */
const GREEDY = -2;

/** How far apart two anchors can be and still have their flags meet: the two cloth lengths together. */
export function conflictReachKm(a: Pick<PoleSite, 'lengthKm'>, b: Pick<PoleSite, 'lengthKm'>): number {
  return a.lengthKm + b.lengthKm;
}

/** A total order on ids that does not depend on the locale: numbers and strings never collide (`1` and `'1'` are two areas). */
function idKey(id: number | string): string {
  return typeof id === 'number' ? `n:${id}` : `s:${id}`;
}

interface Neighbor {
  /** Index in the sorted order. */
  j: number;
  /** For the same tier: 1 at the same spot, falling to 0 at the reach; squared, so a close pair weighs far more than a distant one. */
  weight: number;
  /** The neighbour's pole base less this area's, km as drawn. */
  base: number;
  /** Under a view: the neighbour's screen position less this area's, across and up, km, before any tier; and the reach across. */
  across: number;
  up: number;
  acrossReach: number;
}

/**
 * The tier of every area, by id: 0 up to `maxTiers - 1`. Conflicting areas (anchors nearer than `conflictReachKm`) get
 * different tiers while the cap allows; past the cap, the pair sharing a tier is the farthest apart that the layout can find.
 */
export function poleTiers(sites: readonly PoleSite[], maxTiers: number = MAX_POLE_TIERS, view?: PoleView): Map<number | string, number> {
  const order = [...sites].sort((a, b) => {
    const dr = (a.rank ?? 0) - (b.rank ?? 0);
    if (dr !== 0) return dr;
    const ka = idKey(a.id);
    const kb = idKey(b.id);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const n = order.length;
  const bearing = view ? (view.bearingDeg * Math.PI) / 180 : 0;
  const pitch = view ? (view.elevationDeg * Math.PI) / 180 : 0;
  /** A site's place on the flat screen of the view: across (right) and up, km, tier 0. */
  const screen = (s: PoleSite): { across: number; up: number } => ({
    across: s.x * Math.cos(bearing) + s.z * Math.sin(bearing),
    up: (s.x * Math.sin(bearing) - s.z * Math.cos(bearing)) * Math.sin(pitch) + (s.baseKm ?? 0) * Math.cos(pitch),
  });
  const stepUp = view ? view.tierStepKm * Math.cos(pitch) : 0;
  const clothUp = view ? view.clothHeightKm : 0;
  const labelW = view ? view.labelKm.w : 0;
  const labelH = view ? view.labelKm.h : 0;
  const near: Neighbor[][] = order.map(() => []);
  for (let i = 0; i < n; i++) {
    const a = order[i] as PoleSite;
    const pa = screen(a);
    for (let j = i + 1; j < n; j++) {
      const b = order[j] as PoleSite;
      const reach = conflictReachKm(a, b);
      if (reach <= 0) continue;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      const closeness = d < reach ? 1 - d / reach : 0;
      const weight = closeness > 0 ? PLAN_BASE + PLAN_WEIGHT * closeness * closeness : 0;
      const pb = screen(b);
      // Flags that stream the same way overlap across the screen when their anchors are nearer than one cloth length.
      const acrossReach = reach / 2;
      const up = pb.up - pa.up;
      const meetOnScreen =
        view !== undefined &&
        Math.abs(pb.across - pa.across) < Math.max(acrossReach, labelW) &&
        Math.abs(up) < Math.max(clothUp, labelH) + (maxTiers - 1) * stepUp;
      if (weight === 0 && !meetOnScreen) continue;
      const base = (b.baseKm ?? 0) - (a.baseKm ?? 0);
      (near[i] as Neighbor[]).push({ j, weight, base, across: pb.across - pa.across, up, acrossReach });
      (near[j] as Neighbor[]).push({ j: i, weight, base: -base, across: pa.across - pb.across, up: -up, acrossReach });
    }
  }

  const tier = new Array<number>(n).fill(-1);
  /** What a pair costs: this area on tier `t` and its neighbour `nb` on tier `tn`. */
  const pairCost = (nb: Neighbor, t: number, tn: number): number => {
    // Two flags can cut through each other when they stand at the same height: the same tier, or under a view (which gives the
    // tier step in km) when the ground under them, as drawn, cancels the difference of their tiers.
    // Cloths clear each other from one tier step apart; from 85 % of a step and nearer they can touch, so the cost is whole there.
    const sameHeight = view ? Math.min(1, Math.max(0, (view.tierStepKm - Math.abs(nb.base + (tn - t) * view.tierStepKm)) / (0.15 * view.tierStepKm))) : t === tn ? 1 : 0;
    let cost = nb.weight * sameHeight;
    if (!view) return cost;
    const dUp = Math.abs(nb.up + (tn - t) * stepUp);
    const overAcross = 1 - Math.abs(nb.across) / nb.acrossReach;
    const overUp = 1 - dUp / clothUp;
    if (overAcross > 0 && overUp > 0) cost += SCREEN_WEIGHT * overAcross * overUp;
    // The two temperatures stand on the pole tops: they must not collide either.
    const overLabelAcross = 1 - Math.abs(nb.across) / labelW;
    const overLabelUp = 1 - dUp / labelH;
    if (overLabelAcross > 0 && overLabelUp > 0) cost += LABEL_WEIGHT * overLabelAcross * overLabelUp;
    return cost;
  };
  /** What putting area `i` on each tier costs against the areas already placed (tier >= 0). */
  const costs = (i: number): number[] => {
    const c = new Array<number>(maxTiers).fill(0);
    for (const nb of near[i] as Neighbor[]) {
      const tn = tier[nb.j] as number;
      if (tn < 0) continue;
      for (let t = 0; t < maxTiers; t++) c[t] = (c[t] as number) + pairCost(nb, t, tn);
    }
    return c;
  };
  /** The tier with the lowest cost, a little height costing a little, so the lower of two equal tiers wins. */
  const cheapest = (c: readonly number[]): number => {
    let best = 0;
    for (let t = 1; t < c.length; t++) if ((c[t] as number) + HEIGHT_COST * t < (c[best] as number) + HEIGHT_COST * best - 1e-12) best = t;
    return best;
  };
  /** The whole layout's cost: every pair once, and the height. */
  const total = (): number => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += (costs(i)[tier[i] as number] as number) / 2 + HEIGHT_COST * (tier[i] as number);
    return sum;
  };
  /**
   * Move an area to a strictly cheaper tier, or swap the tiers of two neighbouring areas when that is cheaper (a swap keeps the
   * tiers in use, which a single move cannot do once every conflict is costly), in the stable order, until nothing moves (or
   * after a fixed number of passes).
   */
  const descend = (): void => {
    for (let pass = 0; pass < 20; pass++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const c = costs(i);
        const best = cheapest(c);
        const now = tier[i] as number;
        if ((c[best] as number) + HEIGHT_COST * best < (c[now] as number) + HEIGHT_COST * now - 1e-12) {
          tier[i] = best;
          moved = true;
        }
      }
      for (let i = 0; i < n; i++) {
        for (const nb of near[i] as Neighbor[]) {
          const j = nb.j;
          const ti = tier[i] as number;
          const tj = tier[j] as number;
          if (j < i || ti === tj) continue;
          const before = (costs(i)[ti] as number) + (costs(j)[tj] as number) - pairCost(nb, ti, tj);
          tier[i] = tj;
          tier[j] = ti;
          const after = (costs(i)[tj] as number) + (costs(j)[ti] as number) - pairCost(nb, tj, ti);
          if (after < before - 1e-12) moved = true;
          else {
            tier[i] = ti;
            tier[j] = tj;
          }
        }
      }
      if (!moved) break;
    }
  };

  // A descent ends in the nearest dip, so it starts from many fixed layouts (the greedy one, each tier alone, and stripes of
  // every width and shift through the stable order) and keeps the cheapest end; a tie keeps the earlier start. No randomness.
  const starts: ((i: number) => number)[] = [() => GREEDY];
  for (let t = 0; t < maxTiers; t++) starts.push(() => t);
  for (const width of [1, 2, 3, 5, 7, 9]) {
    for (let shift = 0; shift < maxTiers; shift++) starts.push((i) => (Math.floor(i / width) + shift) % maxTiers);
  }
  for (const stride of [3, 5]) starts.push((i) => (i * stride) % maxTiers);
  let best: number[] = [];
  let bestCost = Infinity;
  for (const start of starts) {
    tier.fill(-1);
    for (let i = 0; i < n; i++) {
      const t = start(i);
      tier[i] = t === GREEDY ? cheapest(costs(i)) : Math.min(maxTiers - 1, t);
    }
    descend();
    const cost = total();
    if (cost < bestCost - 1e-12) {
      bestCost = cost;
      best = [...tier];
    }
  }

  return new Map(order.map((s, i) => [s.id, best[i] as number]));
}
