import { describe, expect, it } from 'vitest';
import { MAP_BOUNDS } from '../../src/contract';
import { getInventory } from '../../src/data/stationInventory';
import { InventorySchema } from '../../src/data/schemas';
import raw from '../../src/data/inventory.json';

describe('inventory.json', () => {
  const inv = getInventory();

  it('parses with the inventory schema', () => {
    expect(InventorySchema.safeParse(raw).success).toBe(true);
  });

  it('was captured for exactly the map bounds', () => {
    expect(inv.bounds).toEqual(MAP_BOUNDS);
  });

  it('carries a capture date', () => {
    expect(inv.capturedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('has stations from both feeds, all inside the bounds', () => {
    expect(inv.nws.length).toBeGreaterThan(0);
    expect(inv.iem.length).toBeGreaterThan(0);
    for (const s of [...inv.nws, ...inv.iem]) {
      expect(s.lon).toBeGreaterThanOrEqual(MAP_BOUNDS.west);
      expect(s.lon).toBeLessThanOrEqual(MAP_BOUNDS.east);
      expect(s.lat).toBeGreaterThanOrEqual(MAP_BOUNDS.south);
      expect(s.lat).toBeLessThanOrEqual(MAP_BOUNDS.north);
    }
  });

  it('is sorted by id, then network, and has no repeats', () => {
    const nwsIds = inv.nws.map((s) => s.id);
    expect(nwsIds).toEqual([...nwsIds].sort());
    expect(new Set(nwsIds).size).toBe(nwsIds.length);
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const sorted = [...inv.iem].sort((a, b) => cmp(a.id, b.id) || cmp(a.network, b.network));
    expect(inv.iem).toEqual(sorted);
    const iemKeys = inv.iem.map((s) => `${s.id}|${s.network}`);
    expect(new Set(iemKeys).size).toBe(iemKeys.length);
  });

  it('has no repeated IEM station id, so reading ids stay unique', () => {
    const ids = inv.iem.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('holds only plausible elevations', () => {
    for (const s of inv.nws) {
      if (s.elevM !== null) {
        expect(s.elevM).toBeGreaterThanOrEqual(-100);
        expect(s.elevM).toBeLessThanOrEqual(9000);
      }
    }
  });

  it('includes the Duluth airport in both feeds', () => {
    expect(inv.nws.some((s) => s.id === 'KDLH')).toBe(true);
    expect(inv.iem.some((s) => s.id === 'DLH' && s.network === 'MN_ASOS')).toBe(true);
  });
});
