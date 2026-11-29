import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { WATER_MARGIN_M } from '../scripts/lib/canopy-map.mjs';
import { terrariumMetres } from '../scripts/lib/terrarium.mjs';
import { CanopyMapJsonSchema, canopyGridMismatch } from '../src/scene/forest';

// The committed canopy maps (scripts/build-canopy-map.mjs) checked against the elevation grids they were cut for.
const dir = join(__dirname, '..', 'public', 'terrain');

const cases = [
  { name: 'duluth-canopy', elevation: 'duluth', budget: 450_000 },
  { name: 'duluth-outer-canopy', elevation: 'duluth-outer', budget: 300_000 },
];

describe.each(cases)('$name', ({ name, elevation, budget }) => {
  const header = CanopyMapJsonSchema.parse(JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')));
  const bytes = readFileSync(join(dir, `${name}.png`));
  const png = PNG.sync.read(bytes);
  const elevMeta = JSON.parse(readFileSync(join(dir, `${elevation}.json`), 'utf8'));
  const elevPng = PNG.sync.read(readFileSync(join(dir, `${elevation}.png`)));

  it('is cut for the elevation grid, one pixel per cell', () => {
    expect(canopyGridMismatch(header.grid, elevMeta)).toBeNull();
    expect([png.width, png.height]).toEqual([elevMeta.width, elevMeta.height]);
  });

  it('matches the bytes and sha256 in its sidecar and keeps its budget', () => {
    expect(header.png.file).toBe(`${name}.png`);
    expect(bytes.length).toBe(header.png.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(header.png.sha256);
    expect(bytes.length).toBeLessThanOrEqual(budget);
  });

  it('has zero cover and height on water, and forest on part of the land', () => {
    let wetForest = 0;
    let forest = 0;
    for (let p = 0; p < png.width * png.height; p++) {
      const o = p * 4;
      const wet = terrariumMetres(elevPng.data[o] as number, elevPng.data[o + 1] as number, elevPng.data[o + 2] as number) <= elevMeta.waterLevelM + WATER_MARGIN_M;
      const r = png.data[o] as number;
      const g = png.data[o + 1] as number;
      if (wet && !(r === 0 && g === 0)) wetForest++;
      if (r > 0) forest++;
    }
    expect(wetForest).toBe(0);
    expect(forest).toBeGreaterThan(png.width * png.height * 0.1);
  });
});
