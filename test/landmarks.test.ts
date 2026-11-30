import { describe, expect, it } from 'vitest';
import { AL, BG, BL, DESIGNS, GP, OL, ORE_DOCK, ORE_DOCKS, axisFromChains, oreDockParts, chainBridge, landmarkDeckM, type Beam, type PartsContext } from '../src/scene/landmarks';
import { SolidSink, srgbHexToLinear } from '../src/scene/solidKit';

const FT = 0.3048;

/** The parts of one design over a flat river (ground = water level everywhere), each deck at its design height. */
function partsOf(key: keyof typeof DESIGNS, uStart: number, uEnd: number): Beam[] {
  const d = DESIGNS[key];
  const ctx: PartsContext = { deckAt: (k, u) => (d.decks[k] as (typeof d.decks)[number]).target(u), groundAt: () => 0, uStart, uEnd };
  return d.parts(ctx);
}

function extent(parts: readonly Beam[], tag: string) {
  const sel = parts.filter((p) => p.tag === tag);
  const us = sel.flatMap((p) => [p.a[0], p.b[0]]);
  const ups = sel.flatMap((p) => [p.a[2], p.b[2]]);
  return { n: sel.length, minU: Math.min(...us), maxU: Math.max(...us), minUp: Math.min(...ups), maxUp: Math.max(...ups) };
}

describe('Aerial Lift Bridge (sheet section 1)', () => {
  const parts = partsOf('aerial-lift', -76, 76);
  it('uses the sheet numbers', () => {
    expect(AL.LIFT_SPAN_M).toBeCloseTo(386 * FT, 0);
    expect(AL.DECK_M).toBeCloseTo(18 * FT, 2);
    expect(AL.OVERHEAD_BOTTOM_ABOVE_DECK_M).toBeCloseTo(163 * FT, 1);
  });
  it('hangs the lift span low between the towers, with its curved top chord and the control house', () => {
    const lift = extent(parts, 'lift-truss');
    expect(lift.maxU - lift.minU).toBeCloseTo(AL.LIFT_SPAN_M, 3);
    expect(lift.minUp).toBeCloseTo(AL.DECK_M, 3);
    expect(lift.maxUp).toBeCloseTo(AL.DECK_M + AL.LIFT_TRUSS_MID_M, 3);
    const cab = extent(parts, 'cab');
    expect(cab.n).toBeGreaterThan(0);
    expect(cab.minUp).toBeGreaterThan(AL.DECK_M + AL.LIFT_TRUSS_MID_M);
  });
  it('stands the towers with vertical inner faces at the span ends, leaning outward at the base, with spires on top', () => {
    const towers = parts.filter((p) => p.tag === 'tower');
    const innerFace = Math.min(...towers.flatMap((p) => [Math.abs(p.a[0]), Math.abs(p.b[0])].map((u) => u - p.w / 2)));
    expect(innerFace).toBeCloseTo(AL.LIFT_SPAN_M / 2, 3);
    const t = extent(parts, 'tower');
    expect(t.maxU).toBeCloseTo(AL.LIFT_SPAN_M / 2 + AL.TOWER_BASE_M - 0.6, 0);
    expect(t.maxUp).toBeCloseTo(AL.DECK_M + AL.TOWER_ABOVE_DECK_M, 3);
    expect(extent(parts, 'spire').maxUp).toBeCloseTo(AL.DECK_M + AL.TOWER_ABOVE_DECK_M + AL.SPIRE_M, 3);
  });
  it('joins the tower tops with the overhead truss, higher than the lift span, its top chord arched', () => {
    const o = extent(parts, 'overhead');
    expect(o.minUp).toBeCloseTo(AL.DECK_M + AL.OVERHEAD_BOTTOM_ABOVE_DECK_M, 3);
    expect(o.maxUp).toBeCloseTo(AL.DECK_M + AL.OVERHEAD_BOTTOM_ABOVE_DECK_M + AL.OVERHEAD_DEPTH_MID_M, 3);
  });
});

describe('Blatnik Bridge (sheet section 2)', () => {
  const parts = partsOf('blatnik', -1200, 1200);
  it('rides the deck at about 120 ft over the channel through a 600 ft arch, ramping down beyond the arch unit', () => {
    expect(BL.MAIN_SPAN_M).toBeCloseTo(600 * FT, 3);
    expect(BL.DECK_M).toBeCloseTo(120 * FT, 3);
    const deck = DESIGNS.blatnik.decks[0];
    expect(deck?.target(0)).toBeCloseTo(BL.DECK_M, 6);
    expect(deck?.target(BL.UNIT_M / 2 + 100)).toBeCloseTo(BL.DECK_M - BL.GRADE * 100, 6);
    const arch = extent(parts, 'arch');
    expect(arch.maxU - arch.minU).toBeCloseTo(BL.MAIN_SPAN_M, 3);
    expect(arch.maxUp).toBeCloseTo(BL.DECK_M + BL.CROWN_ABOVE_DECK_M, 3);
    expect(arch.minUp).toBeCloseTo(BL.DECK_M - BL.FEET_BELOW_DECK_M, 3);
  });
  it('flanks the arch with side trusses to the ends of the arch unit and carries the approaches on regular bents', () => {
    const side = extent(parts, 'side-truss');
    expect(side.maxU).toBeCloseTo(BL.UNIT_M / 2, 3);
    const bents = parts
      .filter((p) => p.tag === 'bent-cap')
      .map((p) => (p.a[0] + p.b[0]) / 2)
      .filter((u) => u > 0)
      .sort((a, b) => a - b);
    const gaps = bents.slice(1).map((u, i) => u - (bents[i] as number));
    expect(bents.length).toBeGreaterThan(10);
    expect(Math.max(...gaps.map((g) => Math.abs(g - BL.BENT_SPACING_M)))).toBeLessThan(1e-6);
  });
});

describe('Bong Bridge (sheet section 3)', () => {
  const parts = partsOf('bong', -1500, 1200);
  it('springs a low, wide tied arch of 500 ft from the deck, about 85 ft high', () => {
    expect(BG.ARCH_SPAN_M).toBeCloseTo(500 * FT, 3);
    const arch = extent(parts, 'arch');
    expect(arch.maxU - arch.minU).toBeCloseTo(BG.ARCH_SPAN_M, 3);
    expect(arch.minUp).toBeCloseTo(BG.DECK_M, 3);
    expect(arch.maxUp).toBeCloseTo(BG.DECK_M + BG.RISE_M, 3);
    expect(extent(parts, 'hanger').n).toBeGreaterThan(8);
  });
  it('steps down from the arch toward both shores on piers about 180 ft apart, tulip piers on the Minnesota side', () => {
    const deck = DESIGNS.bong.decks[0];
    expect(deck?.target(0)).toBeCloseTo(BG.DECK_M, 6);
    expect(deck?.target(900)).toBeLessThan(BG.DECK_M - 20);
    expect(extent(parts, 'tulip').maxU).toBeLessThan(0);
    expect(extent(parts, 'column').minU).toBeGreaterThan(0);
  });
});

describe('Oliver Bridge (sheet section 4)', () => {
  const parts = partsOf('oliver', -470, 110);
  it('stacks a rail deck over a road deck, with the truss between them and a round pivot pier under its middle', () => {
    const decks = DESIGNS.oliver.decks;
    expect(decks.map((d) => d.kind)).toEqual(['rail', 'road']);
    expect(decks[0]?.target(0)).toBeCloseTo(OL.RAIL_DECK_M, 6);
    expect(decks[1]?.target(0)).toBeCloseTo(OL.ROAD_DECK_M, 6);
    const truss = extent(parts, 'truss');
    expect(truss.maxU - truss.minU).toBeCloseTo(OL.TRUSS_M, 3);
    // A deck truss (oliver-2.jpg): its top chord just under the rail deck, nothing of it above the rails, and its bottom chord
    // under the road deck, which runs inside it.
    expect(truss.maxUp).toBeLessThan(OL.RAIL_DECK_M);
    expect(truss.maxUp).toBeGreaterThan(OL.RAIL_DECK_M - 2);
    expect(truss.minUp).toBeLessThan(OL.ROAD_DECK_M - 0.5);
    expect(truss.minUp).toBeGreaterThan(OL.ROAD_DECK_M - 3);
    expect(truss.maxUp - truss.minUp).toBeGreaterThan(OL.RAIL_DECK_M - OL.ROAD_DECK_M - 1);
    expect(extent(parts, 'pivot').n).toBeGreaterThan(0);
    expect(extent(parts, 'bent').n).toBeGreaterThan(10);
  });
});

describe('Grassy Point swing bridge (sheet section 5)', () => {
  const parts = partsOf('grassy-point', -255, 255);
  it('swings a 430 ft through truss, hogged from 35 ft at the ends to 70 ft at the pivot, about 15 ft over the water', () => {
    expect(GP.SWING_M).toBeCloseTo(430 * FT, 3);
    const t = extent(parts, 'swing-truss');
    expect(t.maxU - t.minU).toBeCloseTo(GP.SWING_M, 3);
    expect(t.minUp).toBeCloseTo(GP.DECK_M, 3);
    expect(t.maxUp).toBeCloseTo(GP.DECK_M + GP.PIVOT_DEPTH_M, 3);
    expect(DESIGNS['grassy-point'].decks[0]?.target(0)).toBeCloseTo(GP.DECK_M, 6);
    expect(extent(parts, 'trestle').n).toBeGreaterThan(40);
  });
});

describe('deck height at the ends', () => {
  it('meets the ground plus the lift at an end and reaches the design height inside the blend', () => {
    expect(landmarkDeckM(36, 4, 0.5, 0, 40)).toBeCloseTo(4.5, 9);
    expect(landmarkDeckM(36, 4, 0.5, 40, 40)).toBeCloseTo(36, 9);
    // A design height under the ground is lifted to the ground.
    expect(landmarkDeckM(2, 9, 0.5, 100, 40)).toBeCloseTo(9.5, 9);
  });
});

describe('chains and axes', () => {
  it('chains the bridges that continue a landmark deck end to end', () => {
    const lm = { x: [1, 2], z: [0, 0] };
    const others = [
      { x: [0, 1], z: [0, 0] }, // continues the start
      { x: [3, 2], z: [0.5, 0] }, // continues the end, drawn backwards
      { x: [5, 6], z: [0, 0] }, // elsewhere
    ];
    const c = chainBridge(lm, others, 0.01);
    expect(c.used.sort()).toEqual([0, 1]);
    expect(c.line.x).toEqual([0, 1, 2, 3]);
  });
  it('skips empty entries (a placeholder for the other kind) instead of taking them', () => {
    const c = chainBridge(
      { x: [1, 2], z: [0, 0] },
      [
        { x: [], z: [] },
        { x: [2, 3], z: [0, 0] },
      ],
      0.01,
    );
    expect(c.used).toEqual([1]);
  });
  it('runs the axis of two decks midway between them, from west to east', () => {
    const a = { x: [2, 0], z: [0, 0] };
    const b = { x: [0, 2], z: [0.02, 0.02] };
    const ax = axisFromChains([a, b], 0.01);
    expect(ax.x[0]).toBeCloseTo(0, 6);
    expect(ax.x.at(-1)).toBeCloseTo(2, 6);
    let off = 0;
    for (const z of ax.z) if (!(Math.abs(z - 0.01) < 1e-6)) off++;
    expect(off).toBe(0);
  });
});

describe('SolidSink', () => {
  it('shades a box by face direction, the top brighter than the underside, and counts its triangles', () => {
    const s = new SolidSink([0.3, 0.8, -0.5]);
    s.beam([0, 0, 0], [1, 0, 0], 0.2, 0.2, srgbHexToLinear('#808080'), true);
    expect(s.triangleCount).toBe(12);
    const ys: number[] = [];
    const br: number[] = [];
    for (let t = 0; t < s.triangleCount; t++) {
      const k = t * 9;
      ys.push((s.positions[k + 1]! + s.positions[k + 4]! + s.positions[k + 7]!) / 3);
      br.push(s.colors[k]!);
    }
    const top = br[ys.indexOf(Math.max(...ys))] as number;
    const bottom = br[ys.indexOf(Math.min(...ys))] as number;
    expect(top).toBeGreaterThan(bottom * 1.5);
  });
});

describe('West Duluth ore docks (sheet section 6)', () => {
  it('places the docks from the sheet: Dock 6 beyond the end of its MnDOT approach, on the approach bearing, 60 ft wide and 80 ft high', () => {
    expect(ORE_DOCK.WIDTH_M).toBeCloseTo(60 * FT, 6);
    expect(ORE_DOCK.HEIGHT_M).toBeCloseTo(80 * FT, 6);
    const six = ORE_DOCKS.find((d) => d.name === 'Dock 6');
    expect(six).toBeDefined();
    const [w, e] = ORE_DOCK.DOCK6_APPROACH;
    // The approach runs north-west to south-east; the dock carries on along it.
    const bearing = (Math.atan2((e.lon - w.lon) * Math.cos((46.755 * Math.PI) / 180), e.lat - w.lat) * 180) / Math.PI;
    expect(Math.abs(six!.bearingDeg - bearing)).toBeLessThan(3);
    expect(six!.root.lat).toBeLessThan(e.lat);
    expect(six!.root.lon).toBeGreaterThan(e.lon);
    let bad = 0;
    for (const d of ORE_DOCKS) if (!(d.bearingDeg > 125 && d.bearingDeg < 145 && d.lengthM > 400 && d.lengthM < 750)) bad++;
    expect(bad).toBe(0);
  });
  it('builds a long dark rust-brown body standing out of the water, with chute posts over the top on the ship side', () => {
    const parts = oreDockParts(600);
    const body = extent(parts, 'dock-body');
    expect(body.maxU - body.minU).toBeCloseTo(600, 3);
    const b = parts.find((p) => p.tag === 'dock-body')!;
    expect(body.minUp - b.h / 2).toBeLessThanOrEqual(0);
    expect(body.maxUp + b.h / 2).toBeCloseTo(ORE_DOCK.HEIGHT_M, 3);
    expect(extent(parts, 'chute-post').n).toBeGreaterThan(20);
    expect(extent(parts, 'chute-post').maxUp).toBeGreaterThan(ORE_DOCK.HEIGHT_M);
  });
});
