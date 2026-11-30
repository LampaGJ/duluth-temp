import { describe, expect, it } from 'vitest';
import { diffInventory, formatDiff, MAX_LOSS_FRACTION } from '../../scripts/lib/inventory-diff.mjs';
import type { InventoryLike } from '../../scripts/lib/inventory-diff.mjs';
import { InventorySchema } from '../../src/data/schemas';
import raw from '../../src/data/inventory.json';

const bounds = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
type Inv = InventoryLike & { capturedOn: string; bounds: typeof bounds };
const nwsStation = (id: string) => ({ id, name: `Station ${id}`, lat: 46.8, lon: -92.1, elevM: 200, provider: '' });
const iemStation = (id: string, network = 'MN_ASOS') => ({ id, network, name: `Station ${id}`, lat: 46.8, lon: -92.1 });
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(3, '0')}`);

function inv(nws: string[], iem: Array<[string, string]>): Inv {
  return {
    capturedOn: '2026-11-29',
    bounds,
    nws: nws.map(nwsStation),
    iem: iem.map(([id, network]) => iemStation(id, network)),
  };
}

/** 10 NWS and 20 IEM stations (10 MN_ASOS, 10 WI_ASOS). */
const base = (): Inv =>
  inv(ids('N', 10), [...ids('M', 10).map((id): [string, string] => [id, 'MN_ASOS']), ...ids('W', 10).map((id): [string, string] => [id, 'WI_ASOS'])]);

describe('diffInventory', () => {
  it('reports no change for identical lists, whatever the capture date', () => {
    const old = base();
    const next = { ...base(), capturedOn: '2026-12-06' };
    const d = diffInventory(old, next);
    expect(d.networks.nws).toEqual({ before: 10, after: 10, added: [], removed: [] });
    expect(d.networks.iem.added).toEqual([]);
    expect(d.networks.iem.removed).toEqual([]);
    expect(d.verdict.accept).toBe(true);
    expect(d.verdict.reasons).toEqual([]);
  });

  it('accepts additions only and lists the new ids in code-unit order', () => {
    const old = base();
    const next = inv([...ids('N', 10), 'NEWB', 'NEWA'], [...old.iem.map((s): [string, string] => [s.id, s.network]), ['IEMNEW', 'MN_RWIS']]);
    const d = diffInventory(old, next);
    expect(d.networks.nws.added).toEqual(['NEWA', 'NEWB']);
    expect(d.networks.nws.removed).toEqual([]);
    expect(d.networks.iem.added).toEqual(['IEMNEW|MN_RWIS']);
    expect(d.verdict.accept).toBe(true);
  });

  it('accepts a small loss and lists what went', () => {
    const next = inv(ids('N', 10).slice(1), base().iem.map((s): [string, string] => [s.id, s.network]));
    const d = diffInventory(base(), next);
    expect(d.networks.nws.removed).toEqual(['N000']);
    expect(d.verdict.accept).toBe(true);
  });

  it('accepts a loss of exactly 20 percent and refuses one station more', () => {
    const iem = base().iem.map((s): [string, string] => [s.id, s.network]);
    const atLimit = diffInventory(base(), inv(ids('N', 10).slice(2), iem));
    expect(MAX_LOSS_FRACTION).toBe(0.2);
    expect(atLimit.verdict.accept).toBe(true);
    const over = diffInventory(base(), inv(ids('N', 10).slice(3), iem));
    expect(over.verdict.accept).toBe(false);
    expect(over.verdict.reasons.join(' ')).toMatch(/NWS lost 3 of 10/);
  });

  it('refuses a large IEM loss even when NWS is untouched', () => {
    const old = base();
    const next = inv(ids('N', 10), old.iem.slice(0, 10).map((s): [string, string] => [s.id, s.network]));
    const d = diffInventory(old, next);
    expect(d.verdict.accept).toBe(false);
    expect(d.verdict.reasons.join(' ')).toMatch(/IEM lost 10 of 20/);
  });

  it('refuses a network that drops to zero', () => {
    const d = diffInventory(base(), inv([], base().iem.map((s): [string, string] => [s.id, s.network])));
    expect(d.verdict.accept).toBe(false);
    expect(d.verdict.reasons.join(' ')).toMatch(/NWS dropped to zero/);
  });

  it('refuses a new list that is empty even when the old one was empty too', () => {
    const empty = inv([], []);
    const d = diffInventory(empty, empty);
    expect(d.verdict.accept).toBe(false);
    expect(d.verdict.reasons.join(' ')).toMatch(/NWS dropped to zero/);
    expect(d.verdict.reasons.join(' ')).toMatch(/IEM dropped to zero/);
  });

  it('accepts a new IEM network key and reports it as all added', () => {
    const old = base();
    const next = inv(ids('N', 10), [...old.iem.map((s): [string, string] => [s.id, s.network]), ['R001', 'MN_RWIS'], ['R002', 'MN_RWIS']]);
    const d = diffInventory(old, next);
    expect(d.iemNetworks['MN_RWIS']).toEqual({ before: 0, after: 2, added: ['R001|MN_RWIS', 'R002|MN_RWIS'], removed: [] });
    expect(d.iemNetworks['MN_ASOS']?.added).toEqual([]);
    expect(d.verdict.accept).toBe(true);
  });

  it('refuses an IEM network that vanishes while the IEM total stays inside the limit', () => {
    const old = inv(ids('N', 10), [...ids('M', 50).map((id): [string, string] => [id, 'MN_ASOS']), ['R001', 'MN_RWIS'], ['R002', 'MN_RWIS']]);
    const next = inv(ids('N', 10), ids('M', 50).map((id): [string, string] => [id, 'MN_ASOS']));
    const d = diffInventory(old, next);
    expect(d.verdict.accept).toBe(false);
    expect(d.verdict.reasons.join(' ')).toMatch(/IEM network MN_RWIS dropped to zero/);
  });

  it('treats the same id on two IEM networks as two stations', () => {
    const old = inv(ids('N', 10), [['X1', 'MN_ASOS'], ['X1', 'WI_ASOS']]);
    const next = inv(ids('N', 10), [['X1', 'MN_ASOS'], ['X1', 'WI_ASOS'], ['X1', 'MN_RWIS']]);
    expect(diffInventory(old, next).networks.iem.added).toEqual(['X1|MN_RWIS']);
  });

  it('compares the committed inventory with itself without a change', () => {
    const parsed = InventorySchema.parse(raw);
    const d = diffInventory(parsed, parsed);
    expect(d.networks.nws.added.length + d.networks.nws.removed.length + d.networks.iem.added.length + d.networks.iem.removed.length).toBe(0);
    expect(d.verdict.accept).toBe(true);
  });
});

describe('formatDiff', () => {
  it('starts with one counts line the workflow puts into the commit message', () => {
    const old = base();
    const next = inv([...ids('N', 10).slice(1), 'NEWA', 'NEWB'], old.iem.map((s): [string, string] => [s.id, s.network]));
    const text = formatDiff(diffInventory(old, next));
    expect(text.split('\n')[0]).toBe('counts: NWS +2 -1 (10 -> 11), IEM +0 -0 (20 -> 20)');
    expect(text).toContain('verdict: accepted');
    expect(text).toContain('NWS added: NEWA, NEWB');
    expect(text).toContain('NWS removed: N000');
  });

  it('states the refusal and its reasons', () => {
    const old = base();
    const text = formatDiff(diffInventory(old, inv([], old.iem.map((s): [string, string] => [s.id, s.network]))));
    expect(text).toContain('verdict: refused');
    expect(text).toContain('NWS dropped to zero');
  });

  it('shortens a long id list', () => {
    const old = inv(['A'], [['B', 'MN_ASOS']]);
    const next = inv(['A', ...ids('NEW', 40)], [['B', 'MN_ASOS']]);
    const text = formatDiff(diffInventory(old, next));
    expect(text).toContain('and 15 more');
  });
});
