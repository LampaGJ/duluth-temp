import { describe, expect, it } from 'vitest';
import { MAX_POLE_TIERS, conflictReachKm, poleTiers, type PoleSite, type PoleView } from '../src/scene/poleLayout';

// Issue #41: flag poles vary in height so neighbouring flags do not clip one another.

/** A small deterministic shuffle (no Math.random in a test either: the same order every run). */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const site = (id: number | string, x: number, z: number, lengthKm = 2, rank?: number): PoleSite => (rank === undefined ? { id, x, z, lengthKm } : { id, x, z, lengthKm, rank });

/** Synthetic areas on a jittered grid, `n` of them, with mixed number and string ids. */
function synthetic(n: number): PoleSite[] {
  return Array.from({ length: n }, (_, i) => {
    const col = i % 8;
    const row = Math.floor(i / 8);
    const jitter = ((i * 7919) % 100) / 100 - 0.5;
    return site(i % 3 === 0 ? `area-${i}` : i, col * 3 + jitter, row * 3 - jitter, 1.6 + (i % 5) * 0.2);
  });
}

function sameTierConflicts(sites: readonly PoleSite[], tiers: ReadonlyMap<number | string, number>): number {
  let bad = 0;
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      const a = sites[i] as PoleSite;
      const b = sites[j] as PoleSite;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < conflictReachKm(a, b) && tiers.get(a.id) === tiers.get(b.id)) bad++;
    }
  }
  return bad;
}

describe('pole tiers: conflicting areas get different tiers', () => {
  it('puts two areas whose flags can reach each other on different tiers, and a lone area on tier 0', () => {
    const t = poleTiers([site('a', 0, 0), site('b', 2, 0), site('c', 40, 40)]);
    expect([t.get('a') !== t.get('b'), t.get('c')]).toEqual([true, 0]);
  });

  it('keeps two areas farther apart than both flags together on tier 0', () => {
    const t = poleTiers([site(1, 0, 0, 2), site(2, 4.5, 0, 2)]);
    expect([t.get(1), t.get(2)]).toEqual([0, 0]);
  });

  it('reaches in any direction: the conflict distance is the two cloth lengths together', () => {
    expect(conflictReachKm(site(1, 0, 0, 1.5), site(2, 0, 0, 2.5))).toBe(4);
  });

  it('gives mutually conflicting areas distinct tiers up to the cap', () => {
    const sites = [0, 1, 2, 3].map((i) => site(i, i * 0.5, 0));
    const t = poleTiers(sites);
    expect(new Set(sites.map((s) => t.get(s.id))).size).toBe(MAX_POLE_TIERS);
  });

  it('caps the tiers at four and puts the farthest apart pair on the shared tier', () => {
    // Five areas on a line, all within reach of each other: one tier must be shared, by the two ends.
    const sites = [0, 1, 2, 3, 4].map((i) => site(i, i, 0, 10));
    const t = poleTiers(sites);
    const tiers = sites.map((s) => t.get(s.id) as number);
    const shared = sites.filter((s) => tiers.filter((x) => x === t.get(s.id)).length > 1).map((s) => s.id);
    expect([MAX_POLE_TIERS, Math.max(...tiers) < MAX_POLE_TIERS, shared]).toEqual([4, true, [0, 4]]);
  });

  it('puts the area with the lower rank on the lower tier of a conflicting pair', () => {
    const t = poleTiers([site('z', 0, 0, 2, 1), site('a', 1, 0, 2, 5)]);
    expect([t.get('z'), t.get('a')]).toEqual([0, 1]);
  });
});

describe('pole tiers: deterministic and independent of the input order', () => {
  it('gives the same tiers for the same input twice', () => {
    const sites = synthetic(60);
    expect([...poleTiers(sites)]).toEqual([...poleTiers(sites)]);
  });

  it('gives each area the same tier whatever order the list arrives in', () => {
    const sites = synthetic(60);
    const base = poleTiers(sites);
    const bad: number[] = [];
    for (let seed = 1; seed <= 6; seed++) {
      const t = poleTiers(shuffled(sites, seed));
      if (sites.some((s) => t.get(s.id) !== base.get(s.id))) bad.push(seed);
    }
    expect(bad).toEqual([]);
  });

  it('stays independent of the input order when areas crowd past the cap', () => {
    const sites = Array.from({ length: 12 }, (_, i) => site(i % 2 === 0 ? i : `n${i}`, (i % 4) * 0.3, Math.floor(i / 4) * 0.3, 3));
    const base = poleTiers(sites);
    const bad = [1, 2, 3, 4, 5].filter((seed) => {
      const t = poleTiers(shuffled(sites, seed));
      return sites.some((s) => t.get(s.id) !== base.get(s.id));
    });
    expect(bad).toEqual([]);
  });
});

describe('pole tiers: with the start view', () => {
  const VIEW: PoleView = { bearingDeg: 0, elevationDeg: 20, clothHeightKm: 0.62, tierStepKm: 0.74, labelKm: { w: 0.9, h: 0.6 } };
  const viewSites = (n: number): PoleSite[] => synthetic(n).map((s) => ({ ...s, rank: -s.z, baseKm: 0.05 * s.x }));

  it('keeps the layout the same for the same input, whatever the order, and whole tiers within the cap', () => {
    const sites = viewSites(60);
    const base = poleTiers(sites, MAX_POLE_TIERS, VIEW);
    const bad = [1, 2, 3, 4, 5, 6].filter((seed) => {
      const t = poleTiers(shuffled(sites, seed), MAX_POLE_TIERS, VIEW);
      return sites.some((s) => t.get(s.id) !== base.get(s.id));
    });
    const outside = sites.filter((s) => !Number.isInteger(base.get(s.id)) || (base.get(s.id) as number) < 0 || (base.get(s.id) as number) >= MAX_POLE_TIERS);
    expect([bad, outside.length, base.size]).toEqual([[], 0, 60]);
  });

  it('leaves no two conflicting areas at one height, tier and ground together, when four tiers are enough', () => {
    const sites = viewSites(60).map((s) => ({ ...s, baseKm: 0 })); // on level ground four tiers are enough here
    const t = poleTiers(sites, MAX_POLE_TIERS, VIEW);
    let touching = 0;
    for (let i = 0; i < sites.length; i++) {
      for (let j = i + 1; j < sites.length; j++) {
        const a = sites[i] as PoleSite;
        const b = sites[j] as PoleSite;
        if (Math.hypot(a.x - b.x, a.z - b.z) >= conflictReachKm(a, b)) continue;
        const dh = (b.baseKm ?? 0) + (t.get(b.id) as number) * VIEW.tierStepKm - ((a.baseKm ?? 0) + (t.get(a.id) as number) * VIEW.tierStepKm);
        if (Math.abs(dh) < 0.85 * VIEW.tierStepKm) touching++;
      }
    }
    expect(touching).toBe(0);
  });

  it('counts the ground under a pole: a flag on lower ground does not land at its neighbour height', () => {
    // Two areas 1 km apart; the second stands 0.74 km (one tier step) lower. Equal tiers would put them a step apart already.
    const t = poleTiers([site('hill', 0, 0, 2, 0), { ...site('shore', 1, 0, 2, 1), baseKm: -0.74 }], MAX_POLE_TIERS, VIEW);
    expect([t.get('hill'), t.get('shore')]).toEqual([0, 0]);
  });

  it('leaves an isolated area on tier 0, and keeps the nearer of two stacked areas below the one behind it', () => {
    // North is up the screen: z smaller is farther. Two areas in line, one behind the other; a third far away.
    const sites = [site('near', 0, 1, 2, -1), site('behind', 0, -1, 2, 1), site('alone', 90, 90, 2, -90)];
    const t = poleTiers(sites, MAX_POLE_TIERS, VIEW);
    expect([t.get('alone'), (t.get('near') as number) < (t.get('behind') as number)]).toEqual([0, true]);
  });

  it('puts every pole of a long row on tier 0 when no two can meet', () => {
    const row = Array.from({ length: 10 }, (_, i) => site(`r${i}`, i * 30, 0, 2));
    const t = poleTiers(row, MAX_POLE_TIERS, VIEW);
    expect(row.filter((s) => t.get(s.id) !== 0).length).toBe(0);
  });
});

describe('pole tiers: 60 areas and string ids', () => {
  it('lays out 60 synthetic areas on whole tiers within the cap, one entry each', () => {
    const sites = synthetic(60);
    const t = poleTiers(sites);
    const outside = sites.filter((s) => !Number.isInteger(t.get(s.id)) || (t.get(s.id) as number) < 0 || (t.get(s.id) as number) >= MAX_POLE_TIERS);
    expect([t.size, outside.length]).toEqual([60, 0]);
  });

  it('leaves no two conflicting areas on one tier when four tiers are enough', () => {
    const sites = synthetic(60);
    const t = poleTiers(sites);
    expect(sameTierConflicts(sites, t)).toBe(0);
  });

  it('keeps a number id and the string of the same digits apart, and handles string ids', () => {
    const t = poleTiers([site(1, 0, 0), site('1', 1, 0), site('east-ridge', 2, 0)]);
    expect([t.size, new Set([t.get(1), t.get('1'), t.get('east-ridge')]).size]).toEqual([3, 3]);
  });

  it('returns an empty layout for no areas', () => {
    expect(poleTiers([]).size).toBe(0);
  });
});
