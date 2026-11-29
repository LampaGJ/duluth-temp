import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { signText } from '../src/scene/hoodSigns';
import { RANK_HOOD_TEMP, RANK_HOOD_TEMP_ESTIMATE, hoodTempCandidates, hoodTempKey, tempBox } from '../src/scene/hoodTemps';
import { RANK_AGENCY_AIR, declutter } from '../src/scene/declutter';
import { formatEstimate } from '../src/ui/format';

const red = () => [50, 0, 0] as const;

describe('an estimate above the pole', () => {
  it('leads with a tilde and keeps the scale colour', () => {
    expect(signText('Cody', 5, 'F', red, true)).toEqual({ name: 'Cody', avg: '~41°', chip: [50, 0, 0], estimate: true });
    expect(signText('Cody', 5, 'C', red, true).avg).toBe('~5°');
    expect(signText('Cody', -5, 'C', red, true).avg).toBe('~−5°');
  });

  it('is unchanged for a measured value or a missing one', () => {
    expect(signText('Cody', 5, 'F', red)).toEqual({ name: 'Cody', avg: '41°', chip: [50, 0, 0] });
    expect(signText('Cody', null, 'F', red, true)).toEqual({ name: 'Cody', avg: null, chip: null });
  });

  it('takes a wider box than the same value without the tilde, and the box is what the declutter pass uses', () => {
    expect(tempBox('~36°').w).toBeGreaterThan(tempBox('36°').w);
    const item = { id: 1, text: '~36°', world: { x: 0, y: 0, z: 0 }, distKm: 1 };
    const [c] = hoodTempCandidates([item], () => ({ x: 100, y: 100, onScreen: true }));
    expect(c?.w).toBe(tempBox('~36°').w);
    expect(c?.rank).toBe(RANK_HOOD_TEMP);
    // two estimates whose wider boxes now overlap: one is dropped, never two stacked
    const items = [item, { ...item, id: 2, distKm: 2 }];
    const cands = hoodTempCandidates(items, (w) => ({ x: 100 + (w === item.world ? 0 : 0), y: 100, onScreen: true }));
    expect(declutter(cands).size).toBe(1);
  });

  it('gives way to a measured value in a collision, even when the estimate is nearer the camera', () => {
    const measured = { id: 1, text: '36°', world: { x: 0, y: 0, z: 0 }, distKm: 5 };
    const estimate = { id: 2, text: '~36°', world: { x: 0, y: 0, z: 0 }, distKm: 1, estimate: true };
    const cands = hoodTempCandidates([estimate, measured], () => ({ x: 100, y: 100, onScreen: true }));
    expect(cands.find((c) => c.id === hoodTempKey(2))?.rank).toBe(RANK_HOOD_TEMP_ESTIMATE);
    expect(RANK_HOOD_TEMP_ESTIMATE).toBeGreaterThan(RANK_HOOD_TEMP);
    expect(RANK_HOOD_TEMP_ESTIMATE).toBeLessThan(RANK_AGENCY_AIR);
    expect([...declutter(cands)]).toEqual([hoodTempKey(1)]);
  });

  it('is lighter than a measured value, in the page style sheet', () => {
    const css = readFileSync(join(__dirname, '../src/style.css'), 'utf8');
    expect(css).toMatch(/\.value\.hood-temp\.is-estimate\s*\{[^}]*font-weight:\s*\d+/);
  });
});

describe('formatEstimate', () => {
  it('puts the tilde in front of the value', () => {
    expect(formatEstimate(5, 'C', 1)).toBe('~5.0°');
    expect(formatEstimate(5, 'F')).toBe('~41°');
  });
});
