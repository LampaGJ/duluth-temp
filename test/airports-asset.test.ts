import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { AirportsJsonSchema } from '../src/scene/airportData';
import { gridMismatch } from '../src/scene/neighborhoodData';

// The committed bake (scripts/build-airports.mjs) checked against the files it was cut for, and the pinned capture checked for
// personal data. Loops count offenders and assert once.
const root = join(__dirname, '..');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const text = readFileSync(join(root, 'public', 'terrain', 'duluth-airports.json'), 'utf8');
const data = AirportsJsonSchema.parse(JSON.parse(text));
const grid = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
const manifest = readSourcePin('airports-osm', { readText: (rel) => readFileSync(join(root, rel), 'utf8') });
const raw = readFileSync(join(root, manifest.file));

describe('baked airports', () => {
  it('parses with the page schema, fits the grid and points at the pinned capture', () => {
    expect(gridMismatch(data.grid, grid)).toBeNull();
    expect(sha(raw)).toBe(manifest.sha256);
    expect(data.sources[0]?.rawSha256).toBe(manifest.sha256);
  });

  it('draws the two crossing runways of Duluth International with their numbers, and the runways of Sky Harbor and Bong', () => {
    const dlh = data.runways.filter((r) => r.airport === 'KDLH').map((r) => [...r.ends].sort((a, b) => a - b).join('/'));
    expect(dlh.sort()).toEqual(['3/21', '9/27']);
    expect(data.runways.some((r) => r.airport === 'KDYT')).toBe(true);
    expect(data.runways.filter((r) => r.airport === 'KSUW').length).toBe(2);
    expect(data.runways.filter((r) => r.widthM < 20 || r.widthM > 60).length).toBe(0);
  });

  it('models the terminal, the tower, the hangars and the Cirrus plant', () => {
    const kinds = new Set(data.models.map((m) => m.kind));
    for (const k of ['terminal', 'garage', 'tower', 'maintenance-hangar', 'ang-hangar', 'plant']) expect(kinds.has(k as never)).toBe(true);
  });

  it('keeps every coordinate inside the grid', () => {
    const q = data.quantum;
    let outside = 0;
    const lists = [...data.runways.map((r) => r.points), ...data.taxiways.map((t) => t.points), ...data.aprons.map((a) => a.ring), ...data.models.map((m) => m.ring)];
    for (const l of lists)
      for (let i = 0; i + 1 < l.length; i += 2) {
        const x = (l[i] as number) / q;
        const y = (l[i + 1] as number) / q;
        if (!(x >= 0 && x <= grid.width && y >= 0 && y <= grid.height)) outside++;
      }
    expect(outside).toBe(0);
  });

  it('holds nothing personal: no meta field, no address, no e-mail in the pinned capture or the bake', () => {
    let hits = 0;
    for (const t of [new TextDecoder().decode(raw), text]) for (const word of ['@', '_user', '"uid"', 'changeset', 'timestamp', '"user"', 'addr:']) if (t.includes(word)) hits++;
    expect(hits).toBe(0);
  });
});
