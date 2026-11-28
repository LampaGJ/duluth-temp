import { describe, expect, it } from 'vitest';
import { declutter, labelRank, LABEL_H, LABEL_W, type LabelCandidate } from '../../src/scene/declutter';

const c = (id: string, x: number, y: number, rank: number, tieBreak = 0, extra: Partial<LabelCandidate> = {}): LabelCandidate => ({
  id,
  x,
  y,
  rank,
  tieBreak,
  ...extra,
});

describe('declutter', () => {
  it('defaults to a 32 x 18 px box, the size of a bare value such as 45\u00b0', () => {
    expect(LABEL_W).toBe(32);
    expect(LABEL_H).toBe(18);
  });

  it('keeps everything that does not overlap', () => {
    const kept = declutter([c('a', 100, 100, 1), c('b', 200, 100, 1), c('c', 100, 200, 1)]);
    expect([...kept].sort()).toEqual(['a', 'b', 'c']);
  });

  it('drops the lower-priority label of an overlapping pair', () => {
    const kept = declutter([c('low', 100, 100, 3), c('high', 110, 105, 1)]);
    expect(kept.has('high')).toBe(true);
    expect(kept.has('low')).toBe(false);
  });

  it('treats boxes that only touch as not overlapping', () => {
    const kept = declutter([c('a', 100, 100, 1), c('b', 100 + LABEL_W, 100, 2), c('c', 100, 100 + LABEL_H, 2)]);
    expect(kept.size).toBe(3);
  });

  it('breaks rank ties by the fresher reading (smaller tieBreak), then by input order', () => {
    const fresher = declutter([c('old', 100, 100, 2, 80), c('new', 105, 100, 2, 5)]);
    expect(fresher.has('new')).toBe(true);
    expect(fresher.has('old')).toBe(false);
    const order = declutter([c('first', 100, 100, 2, 5), c('second', 105, 100, 2, 5)]);
    expect(order.has('first')).toBe(true);
    expect(order.has('second')).toBe(false);
  });

  it('is greedy: a dropped label does not block others', () => {
    // a overlaps b, b overlaps c, a does not overlap c. a wins, b drops, c survives.
    const kept = declutter([c('a', 100, 100, 1), c('b', 130, 100, 2), c('c', 160, 100, 3)]);
    expect([...kept].sort()).toEqual(['a', 'c']);
  });

  it('honours per-candidate box sizes (place names are wider)', () => {
    const kept = declutter([c('station', 100, 100, 1), c('place', 150, 100, 9, 0, { w: 120, h: 14 })]);
    expect(kept.has('station')).toBe(true);
    expect(kept.has('place')).toBe(false);
  });

  it('never keeps a label flagged off-screen', () => {
    const kept = declutter([c('gone', 100, 100, 0, 0, { onScreen: false }), c('here', 100, 100, 5)]);
    expect(kept.has('gone')).toBe(false);
    expect(kept.has('here')).toBe(true);
  });

  it('returns an empty set for no candidates', () => {
    expect(declutter([]).size).toBe(0);
  });
});

describe('labelRank', () => {
  const st = (operator: 'government' | 'research' | 'citizen', kind: 'air' | 'water') => ({ operator, headline: { kind } });

  it('orders selected, hovered, agency air, research, citizen air, water', () => {
    const selected = labelRank(st('citizen', 'air'), true, false);
    const hovered = labelRank(st('citizen', 'air'), false, true);
    const agency = labelRank(st('government', 'air'), false, false);
    const research = labelRank(st('research', 'air'), false, false);
    const citizen = labelRank(st('citizen', 'air'), false, false);
    const water = labelRank(st('government', 'water'), false, false);
    expect(selected).toBeLessThan(hovered);
    expect(hovered).toBeLessThan(agency);
    expect(agency).toBeLessThan(research);
    expect(research).toBeLessThan(citizen);
    expect(citizen).toBeLessThan(water);
  });

  it('puts selected above hovered when both apply', () => {
    expect(labelRank(st('citizen', 'air'), true, true)).toBe(labelRank(st('citizen', 'air'), true, false));
  });
});
