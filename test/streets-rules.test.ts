import { describe, expect, it } from 'vitest';
import {
  OVERLAP_CUT_SHARE,
  OVERLAP_CLASSES,
  OVERLAP_RADIUS_M,
  OVERLAP_SHARE,
  OVERLAP_STEP_M,
  STREET_CLASSES,
  classifyStreet,
  isAlreadyDrawn,
  makeRouteIndex,
  partsAwayFromRoutes,
  shareAlongRoutes,
} from '../scripts/lib/ways.mjs';

// The rules of the "Streets" layer in scripts/build-ways.mjs: which OpenStreetMap ways are ordinary streets, and when a trunk, primary or
// secondary way is dropped because the highway routes of duluth-lines.json already draw it. All pure: no files, no clock.

describe('which OpenStreetMap ways are streets', () => {
  it('keeps the six street classes, each as itself', () => {
    expect([...STREET_CLASSES]).toEqual(['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk']);
    const wrong = STREET_CLASSES.filter((highway) => {
      const v = classifyStreet({ highway });
      return !(v.keep && v.class === highway);
    });
    expect(wrong).toEqual([]);
  });

  it('folds a link road into its base class', () => {
    for (const base of ['trunk', 'primary', 'secondary', 'tertiary']) {
      expect(classifyStreet({ highway: `${base}_link` }), base).toEqual({ keep: true, class: base });
    }
  });

  it('leaves the interstates to the highway layer, motorway and its links', () => {
    expect(classifyStreet({ highway: 'motorway' })).toEqual({ keep: false, reason: 'motorway' });
    expect(classifyStreet({ highway: 'motorway_link' })).toEqual({ keep: false, reason: 'motorway' });
  });

  it('leaves every other highway value to the other layers, living streets with the paths', () => {
    const kept: string[] = [];
    for (const highway of ['living_street', 'service', 'track', 'footway', 'path', 'steps', 'cycleway', 'pedestrian', 'bridleway', 'construction', 'proposed', 'road']) {
      const v = classifyStreet({ highway });
      if (v.keep || v.reason !== 'not-a-street') kept.push(highway);
    }
    expect(kept).toEqual([]);
  });

  it('drops a street underground (any tunnel value but no) and keeps a bridge', () => {
    expect(classifyStreet({ highway: 'residential', tunnel: 'yes' })).toEqual({ keep: false, reason: 'tunnel' });
    expect(classifyStreet({ highway: 'primary', tunnel: 'culvert' })).toEqual({ keep: false, reason: 'tunnel' });
    expect(classifyStreet({ highway: 'residential', tunnel: 'no' })).toEqual({ keep: true, class: 'residential' });
    expect(classifyStreet({ highway: 'secondary', bridge: 'yes' })).toEqual({ keep: true, class: 'secondary' });
  });

  it('refuses a way with no highway tag instead of guessing', () => {
    expect(() => classifyStreet({})).toThrow(/no highway tag/);
  });

  it('applies the overlap rule to trunk, primary and secondary only', () => {
    expect([...OVERLAP_CLASSES].sort()).toEqual(['primary', 'secondary', 'trunk']);
  });
});

// A grid of 50 m per pixel: a pixel is 50 m, so 20 m is 0.4 px and the 30 m sample step 0.6 px.
const M_PER_PX = 50;
const px = (m: number) => m / M_PER_PX;
/** The one baked route: a straight east-west road, 5 km long, at y = 10 px. */
const route = [
  [0, 10],
  [100, 10],
];
const index = makeRouteIndex([route], M_PER_PX, OVERLAP_RADIUS_M);
const opts = { stepM: OVERLAP_STEP_M, share: OVERLAP_SHARE };

describe('the overlap rule: when a way is already drawn as a highway route', () => {
  it('states its numbers: 20 m, a sample every 30 m, most of the length being 70%', () => {
    expect([OVERLAP_RADIUS_M, OVERLAP_STEP_M, OVERLAP_SHARE]).toEqual([20, 30, 0.7]);
  });

  it('drops a way that runs along the route', () => {
    const along = [
      [10, 10],
      [60, 10],
    ];
    expect(shareAlongRoutes(along, index, OVERLAP_STEP_M)).toBe(1);
    expect(isAlreadyDrawn(along, index, opts)).toBe(true);
  });

  it('drops a way that runs along the route a few metres off, as an OpenStreetMap centreline does beside a census one', () => {
    const near = [
      [10, 10 + px(12)],
      [60, 10 - px(12)],
    ];
    expect(isAlreadyDrawn(near, index, opts)).toBe(true);
  });

  it('keeps a way that crosses the route at right angles', () => {
    const across = [
      [50, 10 - px(2000)],
      [50, 10 + px(2000)],
    ];
    const share = shareAlongRoutes(across, index, OVERLAP_STEP_M);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(0.1);
    expect(isAlreadyDrawn(across, index, opts)).toBe(false);
  });

  it('keeps a way that runs parallel 60 m away', () => {
    const parallel = [
      [10, 10 + px(60)],
      [60, 10 + px(60)],
    ];
    expect(shareAlongRoutes(parallel, index, OVERLAP_STEP_M)).toBe(0);
    expect(isAlreadyDrawn(parallel, index, opts)).toBe(false);
  });

  it('keeps a way that is along the route for only half of its length', () => {
    const half = [
      [10, 10],
      [60, 10],
      [60, 60],
    ];
    const share = shareAlongRoutes(half, index, OVERLAP_STEP_M);
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);
    expect(isAlreadyDrawn(half, index, opts)).toBe(false);
  });

  it('drops a way that is along the route for most (80%) of its length', () => {
    const most = [
      [10, 10],
      [50, 10],
      [50, 20],
    ];
    const share = shareAlongRoutes(most, index, OVERLAP_STEP_M);
    expect(share).toBeGreaterThan(0.7);
    expect(isAlreadyDrawn(most, index, opts)).toBe(true);
  });

  it('keeps a way past the end of the route, and a way with no route near it', () => {
    expect(
      isAlreadyDrawn(
        [
          [200, 10],
          [250, 10],
        ],
        index,
        opts,
      ),
    ).toBe(false);
    expect(
      isAlreadyDrawn(
        [
          [10, 400],
          [60, 400],
        ],
        index,
        opts,
      ),
    ).toBe(false);
  });

  it('samples a way shorter than the step at both ends, so a short way along the route is still found', () => {
    const stub = [
      [30, 10],
      [30 + px(10), 10],
    ];
    expect(shareAlongRoutes(stub, index, OVERLAP_STEP_M)).toBe(1);
  });

  it('cuts the stretch along the route out of a way that is along it for 30% to under 70% of its length, and keeps the rest', () => {
    expect(OVERLAP_CUT_SHARE).toBe(0.3);
    const half = [
      [10, 10],
      [60, 10],
      [60, 60],
    ];
    const parts = partsAwayFromRoutes(half, index, OVERLAP_STEP_M);
    expect(parts).toHaveLength(1);
    const part = parts[0]!;
    // What is left starts at the corner's far side of the route and ends at the way's own end: none of it is along the route.
    expect(shareAlongRoutes(part, index, OVERLAP_STEP_M)).toBeLessThan(0.1);
    expect(part[part.length - 1]).toEqual([60, 60]);
    // At least half of the way's 100 px is left, and the cut is within one sample step (0.6 px) of where the way leaves the route.
    expect(part[0]![1]).toBeLessThanOrEqual(10 + px(OVERLAP_RADIUS_M) + px(OVERLAP_STEP_M) + 1e-9);
  });

  it('leaves a way with no stretch along a route whole, and returns nothing for a way that is all along it', () => {
    const away = [
      [10, 40],
      [30, 45],
      [60, 40],
    ];
    expect(partsAwayFromRoutes(away, index, OVERLAP_STEP_M)).toEqual([away]);
    expect(
      partsAwayFromRoutes(
        [
          [10, 10],
          [60, 10],
        ],
        index,
        OVERLAP_STEP_M,
      ),
    ).toEqual([]);
  });

  it('does not depend on the direction the way is written or the order of the routes', () => {
    const half = [
      [10, 10],
      [60, 10],
      [60, 60],
    ];
    const reversed = [...half].reverse();
    expect(shareAlongRoutes(reversed, index, OVERLAP_STEP_M)).toBeCloseTo(shareAlongRoutes(half, index, OVERLAP_STEP_M), 1);
    const other = [
      [20, 30],
      [90, 30],
    ];
    const a = makeRouteIndex([route, other], M_PER_PX, OVERLAP_RADIUS_M);
    const b = makeRouteIndex([other, route], M_PER_PX, OVERLAP_RADIUS_M);
    const probe = [
      [15, 10],
      [15, 30],
      [80, 30],
    ];
    expect(shareAlongRoutes(probe, a, OVERLAP_STEP_M)).toBe(shareAlongRoutes(probe, b, OVERLAP_STEP_M));
  });

  it('finds what the grid index finds when every segment is tried (a deterministic scatter of routes and probes)', () => {
    let seed = 12345;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const routes = Array.from({ length: 40 }, () => {
      let x = next() * 80;
      let y = next() * 80;
      return Array.from({ length: 6 }, () => {
        x += (next() - 0.5) * 12;
        y += (next() - 0.5) * 12;
        return [x, y];
      });
    });
    const idx = makeRouteIndex(routes, M_PER_PX, OVERLAP_RADIUS_M);
    const r = px(OVERLAP_RADIUS_M);
    const segDist = (p: number[], a: number[], b: number[]) => {
      const dx = b[0]! - a[0]!;
      const dy = b[1]! - a[1]!;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / len2));
      return Math.hypot(p[0]! - (a[0]! + t * dx), p[1]! - (a[1]! + t * dy));
    };
    let disagreements = 0;
    for (let i = 0; i < 400; i++) {
      // Probe points are placed near a route vertex half the time, so both answers occur.
      const base = routes[i % routes.length]![i % 6]!;
      const p = i % 2 === 0 ? [base[0]! + (next() - 0.5) * 2, base[1]! + (next() - 0.5) * 2] : [next() * 80, next() * 80];
      const brute = routes.some((rt) => rt.some((_, k) => k > 0 && segDist(p, rt[k - 1]!, rt[k]!) <= r));
      // A two-point way of zero length is a single sample at p.
      const viaIndex = shareAlongRoutes([p, p], idx, OVERLAP_STEP_M) === 1;
      if (brute !== viaIndex) disagreements++;
    }
    expect(disagreements).toBe(0);
  });
});
