import { describe, expect, it } from 'vitest';
import { DROPPED_AS_DRAWN, classifyWaterway, classifyWay, cutAndFinish, runsWhere, streamClass, trailClass } from '../scripts/lib/ways.mjs';

// The rules of scripts/build-ways.mjs: which OpenStreetMap ways the "Alleys and paths" layer keeps, how a city trail and a city stream
// are classed, and how lines are cut, joined and simplified. All pure: no files, no clock.

describe('which OpenStreetMap ways are kept', () => {
  it('keeps the minor ways the roads layer does not draw, by class', () => {
    expect(classifyWay({ highway: 'service', service: 'alley' })).toEqual({ keep: true, class: 'alley' });
    expect(classifyWay({ highway: 'service' })).toEqual({ keep: true, class: 'service' });
    expect(classifyWay({ highway: 'footway' })).toEqual({ keep: true, class: 'footway' });
    expect(classifyWay({ highway: 'path' })).toEqual({ keep: true, class: 'path' });
    expect(classifyWay({ highway: 'track' })).toEqual({ keep: true, class: 'track' });
    expect(classifyWay({ highway: 'steps' })).toEqual({ keep: true, class: 'steps' });
    expect(classifyWay({ highway: 'cycleway' })).toEqual({ keep: true, class: 'cycleway' });
    expect(classifyWay({ highway: 'pedestrian' })).toEqual({ keep: true, class: 'pedestrian' });
    expect(classifyWay({ highway: 'living_street' })).toEqual({ keep: true, class: 'living_street' });
  });

  it('drops every road class the roads layer is taken to cover, from motorway down to residential', () => {
    const wrong: string[] = [];
    for (const highway of DROPPED_AS_DRAWN) {
      const c = classifyWay({ highway });
      if (c.keep || c.reason !== 'drawn-as-road') wrong.push(highway);
    }
    expect(wrong).toEqual([]);
    expect([...DROPPED_AS_DRAWN].sort()).toEqual(
      ['motorway', 'motorway_link', 'primary', 'primary_link', 'residential', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'trunk', 'trunk_link', 'unclassified'].sort(),
    );
  });

  it('drops sidewalks, crossings and the other footway kinds that only trace a street', () => {
    for (const footway of ['sidewalk', 'crossing', 'traffic_island', 'access_aisle', 'indoor']) {
      expect(classifyWay({ highway: 'footway', footway }), footway).toEqual({ keep: false, reason: 'sidewalk-or-crossing' });
    }
    // The tag counts on a path too, and an ordinary footway (no kind, or a link) stays.
    expect(classifyWay({ highway: 'path', footway: 'sidewalk' })).toEqual({ keep: false, reason: 'sidewalk-or-crossing' });
    expect(classifyWay({ highway: 'footway', footway: 'link' })).toEqual({ keep: true, class: 'footway' });
  });

  it('drops service roads that are parking aisles, drive-throughs and driveways', () => {
    for (const service of ['parking_aisle', 'drive-through', 'driveway', 'slipway']) {
      expect(classifyWay({ highway: 'service', service }), service).toEqual({ keep: false, reason: 'parking-or-driveway' });
    }
    expect(classifyWay({ highway: 'service', service: 'emergency_access' })).toEqual({ keep: true, class: 'service' });
  });

  it('drops a way underground (any tunnel value but no) and keeps a bridge as a ribbon on the ground', () => {
    expect(classifyWay({ highway: 'footway', tunnel: 'building_passage' })).toEqual({ keep: false, reason: 'tunnel' });
    expect(classifyWay({ highway: 'path', tunnel: 'yes' })).toEqual({ keep: false, reason: 'tunnel' });
    expect(classifyWay({ highway: 'path', tunnel: 'no' })).toEqual({ keep: true, class: 'path' });
    expect(classifyWay({ highway: 'footway', bridge: 'yes' })).toEqual({ keep: true, class: 'footway' });
  });

  it('drops indoor, unbuilt and special classes it does not draw', () => {
    for (const highway of ['corridor', 'construction', 'proposed', 'rest_area', 'raceway', 'crossing']) {
      expect(classifyWay({ highway }), highway).toEqual({ keep: false, reason: 'other-class' });
    }
  });

  it('refuses a way with no highway tag instead of guessing a class', () => {
    expect(() => classifyWay({ name: 'x' })).toThrow(/highway/);
  });
});

describe('which OpenStreetMap waterways are kept', () => {
  it('keeps a stream or a river above ground and drops a culvert or a tunnel', () => {
    expect(classifyWaterway({ waterway: 'stream' })).toEqual({ keep: true, class: 'stream' });
    expect(classifyWaterway({ waterway: 'river' })).toEqual({ keep: true, class: 'stream' });
    expect(classifyWaterway({ waterway: 'stream', tunnel: 'culvert' })).toEqual({ keep: false, reason: 'tunnel' });
    expect(classifyWaterway({ waterway: 'river', tunnel: 'yes' })).toEqual({ keep: false, reason: 'tunnel' });
  });

  it('drops a waterway of another kind', () => {
    expect(classifyWaterway({ waterway: 'ditch' })).toEqual({ keep: false, reason: 'other-class' });
  });
});

describe('city trail use', () => {
  const trail = (Hiking: string | null, MountainBiking: string | null, XCountrySkiing: string | null) => ({ Name: 't', Hiking, MountainBiking, XCountrySkiing });

  it('classes a trail by its main use', () => {
    expect(trailClass(trail('Y', 'N', 'N'))).toBe('hike');
    expect(trailClass(trail('N', 'Y', 'N'))).toBe('bike');
    expect(trailClass(trail('Y', 'Y', 'N'))).toBe('multi');
    expect(trailClass(trail('N', 'N', 'Y'))).toBe('ski');
  });

  it('lets a summer use win over skiing, and puts a trail with none of the three in "other"', () => {
    expect(trailClass(trail('Y', 'N', 'Y'))).toBe('hike');
    expect(trailClass(trail('N', 'Y', 'Y'))).toBe('bike');
    expect(trailClass(trail('N', 'N', 'N'))).toBe('other');
    expect(trailClass(trail(null, null, null))).toBe('other');
  });
});

describe('city stream class', () => {
  it('marks only the trout-flagged segments as trout streams', () => {
    expect(streamClass({ STRM_NAME: 'Lester River', TROUT_FLAG: 1 })).toBe('trout');
    expect(streamClass({ STRM_NAME: 'Lester River', TROUT_FLAG: 0 })).toBe('stream');
    expect(streamClass({ STRM_NAME: null, TROUT_FLAG: null })).toBe('stream');
    expect(streamClass({ STRM_NAME: 'Tischer Creek', TROUT_FLAG: 2 })).toBe('stream');
  });
});

describe('runsWhere', () => {
  it('splits a line where a point fails the test and drops a piece of one point', () => {
    const line = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
    ];
    const runs = runsWhere(line, (p: number[]) => p[0] !== 2 && p[0] !== 5);
    expect(runs).toEqual([
      [
        [0, 0],
        [1, 0],
      ],
      [
        [3, 0],
        [4, 0],
      ],
    ]);
  });

  it('returns the whole line when every point passes', () => {
    const line = [
      [0, 0],
      [1, 1],
    ];
    expect(runsWhere(line, () => true)).toEqual([line]);
  });
});

describe('cutAndFinish: clip to the grid, join, simplify, quantise', () => {
  const grid = { width: 100, height: 80 };

  it('cuts a line at the grid edge, so no coordinate falls outside', () => {
    const out = cutAndFinish(
      [
        [
          [-20, 10],
          [50, 10],
          [130, 10],
        ],
      ],
      grid,
      0.1,
    );
    expect(out).toHaveLength(1);
    const xs = out[0]!.filter((_: number, i: number) => i % 2 === 0);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(100 * 8);
  });

  it('drops a line that lies wholly outside the grid', () => {
    expect(
      cutAndFinish(
        [
          [
            [-20, 10],
            [-5, 10],
          ],
        ],
        grid,
        0.1,
      ),
    ).toEqual([]);
  });

  it('joins two lines that meet end to end into one', () => {
    const out = cutAndFinish(
      [
        [
          [10, 10],
          [20, 10],
        ],
        [
          [20, 10],
          [30, 12],
        ],
      ],
      grid,
      0.01,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual([80, 80, 160, 80, 240, 96]);
  });

  it('simplifies a wiggle under the tolerance and stores integers of one eighth of a pixel', () => {
    const out = cutAndFinish(
      [
        [
          [10, 10],
          [20, 10.05],
          [30, 10],
        ],
      ],
      grid,
      0.5,
    );
    expect(out).toEqual([[80, 80, 240, 80]]);
    expect(out[0]!.every((v: number) => Number.isInteger(v))).toBe(true);
  });

  it('gives the same lines whatever order they arrive in', () => {
    const a = [
      [
        [10, 10],
        [20, 10],
      ],
    ];
    const b = [
      [
        [40, 40],
        [50, 45],
      ],
    ];
    const c = [
      [
        [60, 60],
        [70, 60],
        [80, 65],
      ],
    ];
    const one = cutAndFinish([...a, ...b, ...c], grid, 0.1);
    const two = cutAndFinish([...c, ...a, ...b], grid, 0.1);
    expect(two).toEqual(one);
  });
});
