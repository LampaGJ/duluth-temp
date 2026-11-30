import { describe, expect, it } from 'vitest';
import { OUTER_GRID_POINTS } from '../../src/data/outerModel';
import { MODEL_GRID_POINTS } from '../../src/data/schemas';
import { AMBIENT_OUTER_EVERY_MS } from '../../src/data/snapshot';
import { MODEL_EVERY_MS, modelPointsPer, OUTER_FIELD_EVERY_MS, OUTER_FIELD_RETRY_MS, SNAPSHOT_EVERY_MS } from '../../src/ui/refresh';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('refresh budget', () => {
  it('refreshes the outer grid every 90 minutes', () => {
    expect(OUTER_FIELD_EVERY_MS).toBe(90 * 60_000);
  });

  it('keeps the outer grid alone under 10,000 model points a day and 5,000 an hour', () => {
    expect(modelPointsPer(DAY, OUTER_GRID_POINTS, OUTER_FIELD_EVERY_MS)).toBeLessThan(10_000);
    expect(modelPointsPer(HOUR, OUTER_GRID_POINTS, OUTER_FIELD_EVERY_MS)).toBeLessThan(5_000);
  });

  it('keeps both grids under 5,000 model points an hour', () => {
    const hour = modelPointsPer(HOUR, OUTER_GRID_POINTS, OUTER_FIELD_EVERY_MS) + modelPointsPer(HOUR, MODEL_GRID_POINTS, MODEL_EVERY_MS);
    expect(hour).toBeLessThan(5_000);
  });

  it('counts the first fetch at open', () => {
    expect(modelPointsPer(DAY, 289, HOUR)).toBe(289 * 25);
    expect(modelPointsPer(0, 289, HOUR)).toBe(289);
  });

  it('retries a failed outer grid sooner than an hour, but not within the provider minute', () => {
    expect(OUTER_FIELD_RETRY_MS).toBeGreaterThan(60_000);
    expect(OUTER_FIELD_RETRY_MS).toBeLessThan(OUTER_FIELD_EVERY_MS);
  });

  it('fetches the outer Ambient box less often than the inner snapshot', () => {
    expect(AMBIENT_OUTER_EVERY_MS).toBeGreaterThan(SNAPSHOT_EVERY_MS);
    expect(AMBIENT_OUTER_EVERY_MS).toBe(15 * 60_000);
  });
});
