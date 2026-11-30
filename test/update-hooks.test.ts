import { describe, expect, it } from 'vitest';
import { diffInventory } from '../scripts/lib/inventory-diff.mjs';
import { diffLotTables } from '../scripts/lib/property-changes.mjs';
import { guardCapture, resolveChangeHook } from '../scripts/lib/update/hooks.mjs';
import { loadRegistry, sourceByKey } from '../scripts/lib/update/index.mjs';

// The change and guard hooks of the data updater (issue #58, item change-and-guard-hooks). Pure; synthetic stations, no network.

const registry = loadRegistry();
const inventoryGuard = sourceByKey(registry, 'station-inventory').guard;
if (inventoryGuard === null) throw new Error('the station inventory declares its guard');

const nws = (id: string) => ({ id, name: `Station ${id}`, lat: 46.8, lon: -92.1, elevM: 200, provider: '' });
const iem = (id: string, network: string) => ({ id, network, name: `Station ${id}`, lat: 46.8, lon: -92.1 });
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(3, '0')}`);
type Inv = { nws: ReturnType<typeof nws>[]; iem: ReturnType<typeof iem>[] };
const inv = (n: string[], i: Array<[string, string]>): Inv => ({ nws: n.map(nws), iem: i.map(([id, net]) => iem(id, net)) });
const base = () => inv(ids('N', 10), [...ids('M', 10).map((id): [string, string] => [id, 'MN_ASOS']), ...ids('W', 10).map((id): [string, string] => [id, 'WI_ASOS'])]);

/** The cases of test/data/inventory-diff.test.ts, rebuilt here with the same shapes. */
const CASES: Array<[string, Inv, Inv]> = [
  ['identical', base(), base()],
  [
    'additions only',
    base(),
    inv(
      [...ids('N', 10), 'NEW1'],
      base().iem.map((s): [string, string] => [s.id, s.network]),
    ),
  ],
  [
    'a small loss',
    base(),
    inv(
      ids('N', 9),
      base().iem.map((s): [string, string] => [s.id, s.network]),
    ),
  ],
  [
    'exactly 20 percent',
    base(),
    inv(
      ids('N', 8),
      base().iem.map((s): [string, string] => [s.id, s.network]),
    ),
  ],
  [
    'one more than 20 percent',
    base(),
    inv(
      ids('N', 7),
      base().iem.map((s): [string, string] => [s.id, s.network]),
    ),
  ],
  [
    'a large IEM loss',
    base(),
    inv(
      ids('N', 10),
      ids('M', 10).map((id): [string, string] => [id, 'MN_ASOS']),
    ),
  ],
  [
    'NWS to zero',
    base(),
    inv(
      [],
      base().iem.map((s): [string, string] => [s.id, s.network]),
    ),
  ],
  ['both empty', inv([], []), inv([], [])],
  ['a new IEM network', base(), inv(ids('N', 10), [...base().iem.map((s): [string, string] => [s.id, s.network]), ['X001', 'MN_RWIS']])],
  [
    'a small network vanishes inside the total limit',
    inv(ids('N', 10), [...ids('M', 20).map((id): [string, string] => [id, 'MN_ASOS']), ['R001', 'MN_RWIS']]),
    inv(
      ids('N', 10),
      ids('M', 20).map((id): [string, string] => [id, 'MN_ASOS']),
    ),
  ],
  [
    'the same id on two networks',
    inv(
      ['N1'],
      [
        ['A', 'MN_ASOS'],
        ['A', 'WI_ASOS'],
      ],
    ),
    inv(['N1'], [['A', 'MN_ASOS']]),
  ],
];

describe('generic guard', () => {
  it('gives the verdict and the reasons of scripts/lib/inventory-diff.mjs on every case of its test, through the registry rule', () => {
    const differ = CASES.filter(([, a, b]) => {
      const old = diffInventory(a, b).verdict;
      const now = guardCapture(inventoryGuard, a, b);
      return old.accept !== now.accept || JSON.stringify(old.reasons) !== JSON.stringify(now.reasons);
    }).map(([name]) => name);
    expect(differ).toEqual([]);
    expect(CASES.filter(([, a, b]) => !guardCapture(inventoryGuard, a, b).accept).length).toBeGreaterThanOrEqual(4);
  });

  it('accepts a first capture and counts every keyed record as added', () => {
    const g = guardCapture(inventoryGuard, null, base());
    expect(g.accept).toBe(true);
    expect(g.collections.NWS).toMatchObject({ before: 0, after: 10, added: 10, removed: 0 });
  });

  it('counts changed records by key, beside added and removed', () => {
    const next = base();
    (next.nws[0] as { name: string }).name = 'Renamed';
    expect(guardCapture(inventoryGuard, base(), next).collections.NWS).toMatchObject({ added: 0, removed: 0, changed: 1 });
  });

  it('refuses a collection the new capture does not carry, naming it', () => {
    const g = guardCapture(inventoryGuard, base(), { nws: base().nws });
    expect(g.accept).toBe(false);
    expect(g.reasons.join(' ')).toMatch(/IEM/);
  });
});

describe('change hook by reference', () => {
  it('names diffLotTables of scripts/lib/property-changes.mjs for the property table, and resolves to that very function', async () => {
    const table = sourceByKey(registry, 'property-table-derived');
    expect(table.changeHook).toEqual({ path: 'scripts/lib/property-changes.mjs', name: 'diffLotTables', runBy: 'scripts/build-property.mjs' });
    const hook = await resolveChangeHook(table, (path) => import(`../${path}`));
    expect(hook).toBe(diffLotTables);
  });

  it('refuses a hook name the module does not export', async () => {
    const table = structuredClone(sourceByKey(registry, 'property-table-derived'));
    table.changeHook = { path: 'scripts/lib/property-changes.mjs', name: 'noSuchHook', runBy: 'scripts/build-property.mjs' };
    await expect(resolveChangeHook(table, (path) => import(`../${path}`))).rejects.toThrow(/noSuchHook/);
  });

  it('gives null for a source with no hook', async () => {
    expect(await resolveChangeHook(sourceByKey(registry, 'county-lots'), (path) => import(`../${path}`))).toBe(null);
  });
});
