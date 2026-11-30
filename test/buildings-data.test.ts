import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeRecord, packBuildings } from '../scripts/lib/buildings.mjs';
import { BUILDING_RECORD_BYTES, BuildingsJsonSchema, buildingBinUrl, decodeBuildings, fetchBuildingRecords, loadBuildings } from '../src/scene/buildingData';

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
const SHA = 'ab'.repeat(32);

/** A sidecar that is good in every way, for `total` records. */
function sidecar(total = 3) {
  return {
    format: 'duluth-buildings',
    version: 1,
    record: { bytes: 8, layout: ['u16 x'] },
    encoding: { positionQuantum: 8, sizeScale: 12, angleSteps: 256, heightScale: 2 },
    grid: GRID,
    quantum: 8,
    counts: {
      input: total + 5,
      total,
      byHeightPath: { height: total - 2, floors: 1, default: 1 },
      dropped: { tooSmall: 3, outsideGrid: 1, onWater: 1 },
      keptOnPier: 1,
    },
    prefix: [
      { count: 2, minAreaM2: 100, minHeightM: 5 },
      { count: total, minAreaM2: 40, minHeightM: 2.5 },
    ],
    source: { release: '2026-11-18.0', capturedOn: '2026-11-28', credit: 'Overture Maps Foundation', licence: 'ODbL 1.0' },
    bin: { file: 'duluth-buildings.bin', bytes: total * 8, sha256: SHA },
  };
}

const records = [
  { xQ: 800, yQ: 1600, widthM: 40, depthM: 20, angleDeg: 90, heightM: 30 },
  { xQ: 4000, yQ: 2400, widthM: 10, depthM: 8, angleDeg: 45, heightM: 6.5 },
  { xQ: 7000, yQ: 5960, widthM: 12, depthM: 12, angleDeg: 0, heightM: 4 },
];

describe('BuildingsJsonSchema', () => {
  it('accepts a good sidecar and drops keys the page does not read', () => {
    const parsed = BuildingsJsonSchema.parse(sidecar());
    expect(parsed.counts.total).toBe(3);
    expect(parsed.bin.file).toBe('duluth-buildings.bin');
    expect('record' in parsed && 'layout' in parsed.record).toBe(false);
  });

  it('refuses a wrong format, version, record size or encoding constant', () => {
    const bad = (patch: Record<string, unknown>) => BuildingsJsonSchema.safeParse({ ...sidecar(), ...patch }).success;
    expect(bad({ format: 'duluth-trees' })).toBe(false);
    expect(bad({ version: 2 })).toBe(false);
    expect(bad({ record: { bytes: 10 } })).toBe(false);
    expect(bad({ encoding: { positionQuantum: 8, sizeScale: 16, angleSteps: 256, heightScale: 2 } })).toBe(false);
    expect(bad({ quantum: 4 })).toBe(false);
  });

  it('refuses counts and sizes that do not add up', () => {
    const s = sidecar();
    const bad = (s2: unknown) => BuildingsJsonSchema.safeParse(s2).success;
    expect(bad({ ...s, counts: { ...s.counts, byHeightPath: { height: 3, floors: 1, default: 1 } } })).toBe(false); // paths sum to 5, total is 3
    expect(bad({ ...s, counts: { ...s.counts, input: 9 } })).toBe(false); // input is not total + drops
    expect(bad({ ...s, bin: { ...s.bin, bytes: 25 } })).toBe(false);
    expect(bad({ ...s, prefix: [{ count: 2, minAreaM2: 1, minHeightM: 1 }] })).toBe(false); // does not end at the total
    expect(
      bad({
        ...s,
        prefix: [
          { count: 3, minAreaM2: 1, minHeightM: 1 },
          { count: 3, minAreaM2: 1, minHeightM: 1 },
        ],
      }),
    ).toBe(false); // not increasing
    expect(bad({ ...s, counts: { ...s.counts, keptOnPier: 4 } })).toBe(false);
  });

  it('refuses a bad hash, a negative count, a path in the file name and a bad date', () => {
    const s = sidecar();
    const bad = (s2: unknown) => BuildingsJsonSchema.safeParse(s2).success;
    expect(bad({ ...s, bin: { ...s.bin, sha256: 'xyz' } })).toBe(false);
    expect(bad({ ...s, bin: { ...s.bin, file: '../x.bin' } })).toBe(false);
    expect(bad({ ...s, counts: { ...s.counts, total: -3 } })).toBe(false);
    expect(bad({ ...s, source: { ...s.source, capturedOn: 'yesterday' } })).toBe(false);
    expect(bad({ ...s, grid: { ...GRID, width: 0 } })).toBe(false);
  });
});

describe('decodeBuildings', () => {
  const bytes = packBuildings(records);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  it('turns records into typed arrays: pixels, metres, degrees', () => {
    expect(BUILDING_RECORD_BYTES).toBe(8);
    const d = decodeBuildings(buffer, 3);
    expect(d.count).toBe(3);
    expect(d.x).toBeInstanceOf(Float32Array);
    expect(Array.from(d.x)).toEqual([100, 500, 875]);
    expect(Array.from(d.y)).toEqual([200, 300, 745]);
    expect(d.widthM[0]).toBeGreaterThan(38);
    expect(d.widthM[0]).toBeLessThan(42);
    expect(d.depthM[0]).toBeGreaterThan(19);
    expect(d.depthM[0]).toBeLessThan(21);
    expect(d.angleDeg[0]).toBeCloseTo(90, 0);
    expect(d.angleDeg[1]).toBeCloseTo(45, 0);
    expect(Array.from(d.heightM)).toEqual([30, 6.5, 4]);
  });

  it('agrees with the bake script decoder on every field', () => {
    const d = decodeBuildings(buffer, 3);
    // The script's decoder is the other half of the contract: the same bytes must mean the same numbers.
    const view = new DataView(buffer);
    let off = 0;
    for (let i = 0; i < 3; i++, off += 8) {
      const r = decodeRecord(view, off);
      expect(d.x[i]).toBe(r.xQ / 8);
      expect(d.y[i]).toBe(r.yQ / 8);
      expect(d.widthM[i]).toBeCloseTo(r.widthM, 3);
      expect(d.depthM[i]).toBeCloseTo(r.depthM, 3);
      expect(d.angleDeg[i]).toBeCloseTo(r.angleDeg, 4);
      expect(d.heightM[i]).toBe(r.heightM);
    }
  });

  it('throws when the buffer is not exactly count records long, or the count is not a count', () => {
    expect(() => decodeBuildings(buffer.slice(0, 23), 3)).toThrow(/23 bytes/);
    expect(() => decodeBuildings(buffer, 2)).toThrow(/2 buildings need 16 bytes/);
    expect(() => decodeBuildings(buffer, -1)).toThrow();
    expect(() => decodeBuildings(buffer, 1.5)).toThrow();
    expect(decodeBuildings(new ArrayBuffer(0), 0).count).toBe(0);
  });
});

describe('buildingBinUrl', () => {
  it('is the file name plus the first 16 hex digits of its hash', () => {
    const url = buildingBinUrl({ bin: { file: 'duluth-buildings.bin', sha256: SHA } });
    expect(url).toMatch(/terrain\/duluth-buildings\.bin\?v=abababababababab$/);
  });
});

describe('fetchBuildingRecords', () => {
  const answer = (n: number, status = 200) => ({ ok: status === 200, status, arrayBuffer: async () => new ArrayBuffer(n) }) as unknown as Response;

  it('returns the buffer when the length is right, with one request', async () => {
    const fetchFn = vi.fn(async () => answer(24));
    const buf = await fetchBuildingRecords('u', 24, fetchFn);
    expect(buf.byteLength).toBe(24);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('retries once with cache: reload on a wrong length', async () => {
    const fetchFn = vi.fn(async (_u: string, init?: RequestInit) => answer(init?.cache === 'reload' ? 24 : 16));
    const buf = await fetchBuildingRecords('u', 24, fetchFn);
    expect(buf.byteLength).toBe(24);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[1]?.[1]).toMatchObject({ cache: 'reload' });
  });

  it('throws naming both byte counts when the retry is wrong too, and on an HTTP error', async () => {
    await expect(fetchBuildingRecords('u', 24, async () => answer(16))).rejects.toThrow(/16 bytes.*24 bytes/);
    await expect(fetchBuildingRecords('u', 24, async () => answer(0, 404))).rejects.toThrow(/HTTP 404/);
  });
});

describe('loadBuildings', () => {
  afterEach(() => vi.unstubAllGlobals());
  const bytes = packBuildings(records);
  const jsonReply = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body });
  const binReply = () => ({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });

  function stub(meta: unknown, metaStatus = 200) {
    const fetchMock = vi.fn(async (url: string) => (url.includes('.json') ? jsonReply(meta, metaStatus) : binReply()));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('fetches the sidecar with cache: no-cache and the records by their hashed URL', async () => {
    const fetchMock = stub(sidecar());
    const data = await loadBuildings(GRID);
    expect(data.records.count).toBe(3);
    expect(data.header.counts.total).toBe(3);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit | undefined][];
    expect(calls[0]?.[0]).toMatch(/terrain\/duluth-buildings\.json$/);
    expect(calls[0]?.[1]).toMatchObject({ cache: 'no-cache' });
    expect(calls[1]?.[0]).toMatch(/terrain\/duluth-buildings\.bin\?v=abababababababab$/);
  });

  it('throws a plain reason on an HTTP error, an invalid file or another grid', async () => {
    stub({}, 500);
    await expect(loadBuildings(GRID)).rejects.toThrow(/HTTP 500/);
    stub({ format: 'nope' });
    await expect(loadBuildings(GRID)).rejects.toThrow(/not valid/);
    stub(sidecar());
    await expect(loadBuildings({ ...GRID, width: 100 })).rejects.toThrow(/does not fit the terrain/);
  });
});
