import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OVERTURE_RELEASE } from '../scripts/lib/buildings-capture.mjs';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { planHash } from '../scripts/lib/update/assemble.mjs';
import { loadRegistry, sourceByKey } from '../scripts/lib/update/index.mjs';
import { globalPxToLonLat } from '../src/geo';
import { BuildingsJsonSchema, decodeBuildings, type BuildingRecords } from '../src/scene/buildingData';
import { gridMismatch } from '../src/scene/neighborhoodData';

// The committed bake (scripts/build-buildings.mjs) checked against the files it was cut for. Nothing here reads the
// uncommitted capture cache (data/cache/). Every loop over the records counts offenders and asserts once: one `expect` per
// record passes locally and times out on a CI runner.
const root = join(__dirname, '..');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const jsonText = readFileSync(join(root, 'public', 'terrain', 'duluth-buildings.json'), 'utf8');
const bin = readFileSync(join(root, 'public', 'terrain', 'duluth-buildings.bin'));
const rawHeader = JSON.parse(jsonText) as { source: { rawSha256: string } };
const header = BuildingsJsonSchema.parse(rawHeader);
const grid = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
const manifest = parseInputsManifest(readFileSync(join(root, 'data', 'raw', 'buildings-inputs.json'), 'utf8'), 'data/raw/buildings-inputs.json', 'duluth-updater-inputs');
const source = sourceByKey(loadRegistry(), 'buildings-overture');
const data: BuildingRecords = decodeBuildings(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer, header.counts.total);
const n = data.count;

/** Importance of record i as the page sees it (decoded, so rounded to the stored steps). */
const importance = (i: number) => (data.heightM[i] as number) * Math.sqrt((data.widthM[i] as number) * (data.depthM[i] as number));

/** Longitude and latitude of every centre. */
const lon = new Float64Array(n);
const lat = new Float64Array(n);
for (let i = 0; i < n; i++) {
  const ll = globalPxToLonLat(grid.originPx.x + (data.x[i] as number), grid.originPx.y + (data.y[i] as number), grid.zoom);
  lon[i] = ll.lon;
  lat[i] = ll.lat;
}

describe('baked buildings', () => {
  it('parses with the page schema and was cut for the committed elevation grid', () => {
    expect(gridMismatch(header.grid, grid)).toBeNull();
    expect(header.quantum).toBe(8);
  });

  it('has the bytes and sha256 its sidecar and the pinned capture say', () => {
    expect(bin.length).toBe(header.bin.bytes);
    expect(sha(bin)).toBe(header.bin.sha256);
    expect(n).toBe(header.counts.total);
    expect(rawHeader.source.rawSha256).toBe(manifest.sha256); // the page schema does not keep this field
    expect(header.counts.input).toBe(manifest.records);
    // The manifest is the updater's (duluth-updater-inputs): it holds the hash of the plan, which names the release in its SQL, instead of the release itself.
    expect(manifest.planSha256).toBe(planHash(source));
    expect(header.source.release).toBe(OVERTURE_RELEASE);
    expect(source.request.kind === 'engine-query' && source.request.text.includes(`/release/${header.source.release}/`)).toBe(true);
    expect(header.source.capturedOn).toBe(manifest.capturedOn);
  });

  it('stays inside the budgets: 110,000 records and 880,000 bytes', () => {
    expect(n).toBeLessThanOrEqual(110_000);
    expect(bin.length).toBeLessThanOrEqual(880_000);
    expect(n).toBeGreaterThan(50_000);
  });

  it('puts every centre inside the grid', () => {
    let outside = 0;
    for (let i = 0; i < n; i++) {
      const x = data.x[i] as number;
      const y = data.y[i] as number;
      if (!(x >= 0 && x < grid.width && y >= 0 && y < grid.height)) outside++;
    }
    expect(outside).toBe(0);
  });

  it('gives every building a positive size, the longer side first, an angle in [0, 180) and a height of 2.5 m or more', () => {
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const w = data.widthM[i] as number;
      const d = data.depthM[i] as number;
      const a = data.angleDeg[i] as number;
      const h = data.heightM[i] as number;
      if (!(w > 0 && d > 0 && w >= d && a >= 0 && a < 180 && h >= 2.5 && h <= 120)) bad++;
    }
    expect(bad).toBe(0);
  });

  it('is in non-increasing importance order (within the rounding of the stored steps)', () => {
    // Heights are stored in half metres and sides on a square-root scale, so two neighbours can swap by a few per cent once decoded;
    // a real break in the order shows as a jump well beyond that, and as a rise in the mean of a block of records.
    let jumps = 0;
    for (let i = 0; i + 1 < n; i++) if (importance(i + 1) > 1.5 * importance(i)) jumps++;
    expect(jumps).toBe(0);
    const BLOCK = 1000;
    let rises = 0;
    let previous = Infinity;
    for (let start = 0; start + BLOCK <= n; start += BLOCK) {
      let sum = 0;
      for (let i = start; i < start + BLOCK; i++) sum += importance(i);
      const mean = sum / BLOCK;
      if (!(mean <= previous)) rises++;
      previous = mean;
    }
    expect(rises).toBe(0);
  });

  it('has the tallest building near the harbour (an 86 m industrial structure), and a building over 40 m in downtown Duluth', () => {
    let tallest = 0;
    for (let i = 1; i < n; i++) if ((data.heightM[i] as number) > (data.heightM[tallest] as number)) tallest = i;
    expect(data.heightM[tallest]).toBeGreaterThan(80);
    expect(Math.abs((lon[tallest] as number) - -92.0986)).toBeLessThan(0.003);
    expect(Math.abs((lat[tallest] as number) - 46.7518)).toBeLessThan(0.003);
    // Downtown: lon -92.12 to -92.08, lat 46.775 to 46.80.
    let downtownMax = 0;
    for (let i = 0; i < n; i++) {
      if ((lon[i] as number) > -92.12 && (lon[i] as number) < -92.08 && (lat[i] as number) > 46.775 && (lat[i] as number) < 46.8) downtownMax = Math.max(downtownMax, data.heightM[i] as number);
    }
    expect(downtownMax).toBeGreaterThan(40);
  });

  it('holds at least 5,000 buildings on the Superior side (east of -92.11, south of 46.74)', () => {
    let superior = 0;
    for (let i = 0; i < n; i++) if ((lon[i] as number) > -92.11 && (lat[i] as number) < 46.74) superior++;
    expect(superior).toBeGreaterThanOrEqual(5000);
  });

  it('has a prefix table that matches the records it describes', () => {
    let mismatches = 0;
    for (const p of header.prefix) {
      let minArea = Infinity;
      let minHeight = Infinity;
      for (let i = 0; i < p.count; i++) {
        minArea = Math.min(minArea, (data.widthM[i] as number) * (data.depthM[i] as number));
        minHeight = Math.min(minHeight, data.heightM[i] as number);
      }
      // The table holds the real footprint and height; the file holds them rounded to the stored steps.
      if (!(minArea >= p.minAreaM2 * 0.8 && minArea <= p.minAreaM2 * 1.25)) mismatches++;
      if (!(Math.abs(minHeight - p.minHeightM) <= 0.5)) mismatches++;
    }
    expect(mismatches).toBe(0);
    expect(header.prefix[0]?.count).toBe(2000);
    expect(header.prefix.at(-1)?.count).toBe(n);
  });

  it('records the credit the licence needs, and no personal data', () => {
    expect(header.source.credit).toContain('Overture Maps Foundation');
    expect(header.source.credit).toContain('OpenStreetMap contributors');
    expect(header.source.credit).toContain('Microsoft');
    expect(header.source.licence).toMatch(/ODbL/);
    expect(manifest.credit).toBe(header.source.credit);
    expect(source.outputs.map((o) => o.store)).toEqual(['cache']); // the capture cache is not committed (the old manifest said `committed: false`)
    expect(jsonText).not.toContain('@');
    expect(readFileSync(join(root, 'data', 'raw', 'buildings-inputs.json'), 'utf8')).not.toContain('@');
  });
});
