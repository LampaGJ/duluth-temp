import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAP_BOUNDS, OUTER_BOUNDS } from '../../src/contract';
import { getInventory } from '../../src/data/stationInventory';
import { inOuterDisc } from '../../src/data/util';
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

  it('captured IEM for exactly the outer box', () => {
    expect(inv.iemBounds).toEqual(OUTER_BOUNDS);
  });

  it('has stations from both feeds: NWS inside the map bounds, IEM inside the outer box', () => {
    expect(inv.nws.length).toBeGreaterThan(0);
    expect(inv.iem.length).toBeGreaterThan(0);
    const inBox = (s: { lat: number; lon: number }, b: typeof MAP_BOUNDS | typeof OUTER_BOUNDS) =>
      s.lon >= b.west && s.lon <= b.east && s.lat >= b.south && s.lat <= b.north;
    expect(inv.nws.filter((s) => !inBox(s, MAP_BOUNDS))).toEqual([]);
    expect(inv.iem.filter((s) => !inBox(s, OUTER_BOUNDS))).toEqual([]);
  });

  it('has IEM stations outside the inner map', () => {
    const outside = inv.iem.filter((s) => s.lon < MAP_BOUNDS.west || s.lon > MAP_BOUNDS.east || s.lat < MAP_BOUNDS.south || s.lat > MAP_BOUNDS.north);
    expect(outside.length).toBeGreaterThan(5);
    expect(outside.filter((s) => !inOuterDisc(s.lat, s.lon))).toEqual([]);
  });

  it('takes both boxes from the contract, so the script cannot drift from the page', () => {
    const script = readFileSync(join(__dirname, '../../scripts/capture-inventory.mjs'), 'utf8');
    expect(script).toMatch(/import \{[^}]*MAP_BOUNDS[^}]*OUTER_BOUNDS[^}]*\} from '\.\.\/src\/contract\.ts'/);
    expect(script).not.toMatch(/-92\.45|-93\.05/);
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
