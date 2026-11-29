import { describe, expect, it } from 'vitest';
import { DEFAULT_POINTS, classifyPositions, isDefaultPoint } from '../../src/data/position';

const st = (key: string, name: string, lat: number, lon: number, operator: 'government' | 'citizen' | 'research' = 'citizen') => ({ key, name, lat, lon, operator });

describe('isDefaultPoint (clause a: a known default point, equal to 4 decimals)', () => {
  it('lists the Duluth city centre first, with a reason', () => {
    expect(DEFAULT_POINTS[0]).toMatchObject({ lat: 46.7867, lon: -92.1005 });
    expect(DEFAULT_POINTS.every((p) => p.why.length > 10)).toBe(true);
  });

  it('matches the exact point and anything that rounds to it at 4 decimals', () => {
    expect(isDefaultPoint(46.7867, -92.1005)).toBe(true);
    expect(isDefaultPoint(46.78671, -92.10049)).toBe(true);
    expect(isDefaultPoint(46.78674, -92.10054)).toBe(true);
  });

  it('does not match a point that is near but not equal at 4 decimals', () => {
    expect(isDefaultPoint(46.7868, -92.1005)).toBe(false);
    expect(isDefaultPoint(46.7867, -92.1006)).toBe(false);
    expect(isDefaultPoint(46.7857, -92.1005)).toBe(false);
  });
});

describe('classifyPositions', () => {
  it('flags a station at the default point as default-point', () => {
    const out = classifyPositions([st('a', 'FrenchRiverDuo', 46.7867, -92.1005), st('b', 'Elsewhere', 46.8, -92.2)]);
    expect([...out]).toEqual([['a', 'default-point']]);
  });

  it('flags every station when two with different names share coordinates to 5 decimals (clause b)', () => {
    const out = classifyPositions([
      st('a', 'North Shore One', 46.81234, -92.01234),
      st('b', 'North Shore Two', 46.81234, -92.01234),
      st('c', 'Lone', 46.9, -92.2),
    ]);
    expect([...out].sort()).toEqual([
      ['a', 'shared-point'],
      ['b', 'shared-point'],
    ]);
  });

  it('treats the same name at the same point as one station, not as suspect', () => {
    const out = classifyPositions([st('a', 'Same Name', 46.81234, -92.01234), st('b', ' same name ', 46.81234, -92.01234)]);
    expect(out.size).toBe(0);
  });

  it('does not flag stations that are close but differ at the 5th decimal', () => {
    const out = classifyPositions([st('a', 'One', 46.81234, -92.01234), st('b', 'Two', 46.81235, -92.01234)]);
    expect(out.size).toBe(0);
  });

  it('labels a station caught by both clauses as default-point', () => {
    const out = classifyPositions([st('a', 'One', 46.7867, -92.1005), st('b', 'Two', 46.7867, -92.1005)]);
    expect([...out].sort()).toEqual([
      ['a', 'default-point'],
      ['b', 'default-point'],
    ]);
  });

  it('never doubts an agency station, and a lone citizen station beside one is its duplicate feed, not a clash', () => {
    // Live finding: an airport's agency station and the citizen feed's copy of it (different names) share one real point.
    const out = classifyPositions([
      st('gov', 'Duluth International Airport', 46.84208, -92.19361, 'government'),
      st('cit', 'KDLH', 46.84208, -92.19361, 'citizen'),
      st('gov2', 'Other Agency Name', 46.84208, -92.19361, 'research'),
    ]);
    expect(out.size).toBe(0);
  });

  it('flags the citizen stations that clash even when an agency station stands at the same point', () => {
    const out = classifyPositions([
      st('gov', 'Agency', 46.81234, -92.01234, 'government'),
      st('c1', 'Citizen One', 46.81234, -92.01234),
      st('c2', 'Citizen Two', 46.81234, -92.01234),
    ]);
    expect([...out].sort()).toEqual([
      ['c1', 'shared-point'],
      ['c2', 'shared-point'],
    ]);
  });

  it('is empty for no stations', () => {
    expect(classifyPositions([]).size).toBe(0);
  });
});
