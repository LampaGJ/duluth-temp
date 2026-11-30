import { describe, expect, it } from 'vitest';
import { OUTER_GRID_POINTS } from '../../src/data/outerModel';
import { MODEL_GRID_POINTS } from '../../src/data/schemas';
import {
  BUDGET_WINDOW_MS,
  createPointBudget,
  isDue,
  MODEL_EVERY_MS,
  MODEL_POINT_CAP,
  modelPointsPer,
  OUTER_FIELD_EVERY_MS,
  PLANNED_DAILY_POINTS,
  PRIORITY_POINT_CAP,
} from '../../src/ui/refresh';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('the planned worst case', () => {
  it('keeps a page open and visible for 24 hours, Model and Areas layers both on, at or under 9,000 points', () => {
    const planned = modelPointsPer(DAY, OUTER_GRID_POINTS, OUTER_FIELD_EVERY_MS) + modelPointsPer(DAY, MODEL_GRID_POINTS, MODEL_EVERY_MS);
    expect(planned).toBeLessThanOrEqual(9_000);
    expect(PLANNED_DAILY_POINTS).toBe(planned);
  });

  it('leaves room for clicked points under the provider limit of 10,000', () => {
    expect(10_000 - PLANNED_DAILY_POINTS).toBeGreaterThanOrEqual(1_000);
  });

  it('keeps every hour under the provider limit of 5,000 points', () => {
    const hour = modelPointsPer(HOUR, OUTER_GRID_POINTS, OUTER_FIELD_EVERY_MS) + modelPointsPer(HOUR, MODEL_GRID_POINTS, MODEL_EVERY_MS);
    expect(hour).toBeLessThan(5_000);
  });

  it('leaves the guard a quiet day: replaying 48 hours of ticks at the planned intervals never turns a request down', () => {
    const budget = createPointBudget();
    let lastOuter: number | null = null;
    let lastModel: number | null = null;
    let refused = 0;
    for (let t = 0; t <= 2 * DAY; t += 30_000) {
      if (isDue(t, lastOuter, OUTER_FIELD_EVERY_MS, false)) {
        lastOuter = t;
        if (!budget.request(t, OUTER_GRID_POINTS, 'priority')) refused += 1;
      }
      if (isDue(t, lastModel, MODEL_EVERY_MS, false)) {
        lastModel = t;
        if (!budget.request(t, MODEL_GRID_POINTS, 'model')) refused += 1;
      }
    }
    expect(refused).toBe(0);
  });
});

describe('createPointBudget', () => {
  it('lets a request go and counts it', () => {
    const b = createPointBudget();
    expect(b.used(0)).toBe(0);
    expect(b.request(0, 143, 'model')).toBe(true);
    expect(b.used(0)).toBe(143);
  });

  it('turns a model request down once it would pass the model cap, and does not count the request it refused', () => {
    const b = createPointBudget();
    expect(b.request(0, MODEL_POINT_CAP - 100, 'priority')).toBe(true);
    expect(b.request(1, 143, 'model')).toBe(false);
    expect(b.used(1)).toBe(MODEL_POINT_CAP - 100);
    expect(b.request(1, 100, 'model')).toBe(true);
  });

  it('lets the outer grid and a clicked point through after the model layer is turned down, up to the priority cap', () => {
    const b = createPointBudget();
    b.request(0, MODEL_POINT_CAP, 'priority');
    expect(b.request(1, MODEL_GRID_POINTS, 'model')).toBe(false);
    expect(b.request(2, OUTER_GRID_POINTS, 'priority')).toBe(true);
    expect(b.request(3, 1, 'priority')).toBe(true);
    expect(b.request(4, PRIORITY_POINT_CAP, 'priority')).toBe(false);
  });

  it('keeps the model cap one outer grid below the priority cap, so a turned down model never starves the outer grid', () => {
    expect(MODEL_POINT_CAP + OUTER_GRID_POINTS).toBeLessThanOrEqual(PRIORITY_POINT_CAP);
    expect(PRIORITY_POINT_CAP).toBeLessThan(10_000);
  });

  it('forgets a request 24 hours after it was made', () => {
    const b = createPointBudget();
    b.request(0, 5_000, 'priority');
    b.request(HOUR, 4_000, 'priority');
    expect(b.used(BUDGET_WINDOW_MS - 1)).toBe(9_000);
    expect(b.used(BUDGET_WINDOW_MS)).toBe(4_000);
    expect(b.request(BUDGET_WINDOW_MS, MODEL_GRID_POINTS, 'model')).toBe(true);
    expect(b.used(BUDGET_WINDOW_MS + HOUR)).toBe(MODEL_GRID_POINTS);
  });

  it('counts a request that was made but then failed: the provider counted it too', () => {
    const b = createPointBudget();
    b.request(0, OUTER_GRID_POINTS, 'priority');
    expect(b.used(1)).toBe(OUTER_GRID_POINTS);
  });

  it('holds no storage: two budgets know nothing of each other', () => {
    const a = createPointBudget();
    const b = createPointBudget();
    a.request(0, 1_000, 'priority');
    expect(b.used(0)).toBe(0);
  });

  it('refuses a request of zero or fewer points without counting it', () => {
    const b = createPointBudget();
    expect(b.request(0, 0, 'model')).toBe(false);
    expect(b.request(0, -5, 'priority')).toBe(false);
    expect(b.used(0)).toBe(0);
  });
});
