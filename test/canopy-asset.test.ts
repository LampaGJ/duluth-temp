import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { decodeCanopyPixel } from '../scripts/lib/canopy.mjs';
import { terrariumMetres } from '../scripts/lib/terrarium.mjs';

// The committed lidar canopy bake (scripts/build-canopy.mjs) checked against the files it was cut for. No PDAL, no network.
const raw = join(__dirname, '..', 'data', 'raw');
const terrain = join(__dirname, '..', 'public', 'terrain');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(readFileSync(join(raw, 'canopy-inputs.json'), 'utf8'));
const innerMeta = JSON.parse(readFileSync(join(terrain, 'duluth.json'), 'utf8'));

interface GridEntry {
  name: string;
  file: string;
  elevationGrid: { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
  elevationSha256: string;
  bytes: number;
  sha256: string;
  landCells: number;
  answeredLandCells: number;
  lidarAnswerShareOfLand: number;
  meanLandCover: number;
}

const entries: GridEntry[] = manifest.grids;

describe('canopy-inputs.json', () => {
  it('records the licence, the capture date, the tool and the resources', () => {
    expect(manifest.licence).toBe('USGS 3DEP lidar, public domain');
    expect(manifest.capturedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(manifest.pdal).toMatch(/^pdal \d/);
    expect(manifest.eptResources.length).toBeGreaterThan(0);
    for (const r of manifest.eptResources) expect(r.url).toMatch(/^https:\/\/s3-us-west-2\.amazonaws\.com\/usgs-lidar-public\/.+\/ept\.json$/);
    expect(manifest.totalPointsRead).toBeGreaterThan(1_000_000);
    expect(manifest.chunkCount).toBeGreaterThan(0);
    expect(manifest.pipeline.stepA.pipeline[0].type).toBe('readers.ept');
    expect(Array.isArray(manifest.failedChunks)).toBe(true);
  });

  it('has the two grids, inner and outer', () => {
    expect(entries.map((e) => e.name)).toEqual(['canopy-inner', 'canopy-outer']);
  });
});

describe.each(entries)('$name', (entry) => {
  const bytes = readFileSync(join(raw, entry.file));
  const png = PNG.sync.read(bytes);
  const elevName = entry.name === 'canopy-inner' ? 'duluth' : 'duluth-outer';
  const elevMeta = JSON.parse(readFileSync(join(terrain, `${elevName}.json`), 'utf8'));
  const elevBytes = readFileSync(join(terrain, `${elevName}.png`));
  const elev = PNG.sync.read(elevBytes);

  it('matches its recorded sha256 and length, and the elevation grid it was cut for', () => {
    expect(sha(bytes)).toBe(entry.sha256);
    expect(bytes.length).toBe(entry.bytes);
    expect(sha(elevBytes)).toBe(entry.elevationSha256);
    expect(entry.elevationGrid).toEqual({ zoom: elevMeta.zoom, originPx: elevMeta.originPx, width: elevMeta.width, height: elevMeta.height });
    expect([png.width, png.height]).toEqual([elevMeta.width, elevMeta.height]);
  });

  it('has only the two blue values, and zeros for cover and height where there is no lidar answer; water has no cover', () => {
    // Count the offending pixels and assert once: an `expect` per pixel (hundreds of thousands
    // of calls) took over 5 s on the build server and timed the test out.
    const waterLimit = innerMeta.waterLevelM + 1;
    let badBlue = 0;
    let valueWithoutAnswer = 0;
    let coverOnWater = 0;
    for (let p = 0; p < png.width * png.height; p++) {
      const r = png.data[p * 4] as number;
      const g = png.data[p * 4 + 1] as number;
      const b = png.data[p * 4 + 2] as number;
      if (b !== 0 && b !== 255) badBlue++;
      if (b === 0 && (r !== 0 || g !== 0)) valueWithoutAnswer++;
      const metres = terrariumMetres(elev.data[p * 4] as number, elev.data[p * 4 + 1] as number, elev.data[p * 4 + 2] as number);
      if (metres <= waterLimit && (r !== 0 || g !== 0)) coverOnWater++;
    }
    expect({ badBlue, valueWithoutAnswer, coverOnWater }).toEqual({ badBlue: 0, valueWithoutAnswer: 0, coverOnWater: 0 });
  });

  it('agrees with the statistics the manifest records for it', () => {
    let land = 0;
    let answered = 0;
    let cover = 0;
    const waterLimit = innerMeta.waterLevelM + 1;
    const outsideScope = entry.name === 'canopy-outer';
    let inScope = 0;
    for (let p = 0; p < png.width * png.height; p++) {
      const metres = terrariumMetres(elev.data[p * 4] as number, elev.data[p * 4 + 1] as number, elev.data[p * 4 + 2] as number);
      if (metres <= waterLimit) continue;
      inScope++;
      const c = decodeCanopyPixel(png.data[p * 4] as number, png.data[p * 4 + 1] as number, png.data[p * 4 + 2] as number);
      if (!outsideScope) {
        land++;
        if (c.covered) {
          answered++;
          cover += c.cover;
        }
      }
    }
    expect(inScope).toBeGreaterThan(0);
    if (!outsideScope) {
      expect(land).toBe(entry.landCells);
      expect(answered).toBe(entry.answeredLandCells);
      expect(Math.abs(cover / answered - entry.meanLandCover)).toBeLessThan(0.0006);
      expect(Math.abs(answered / land - entry.lidarAnswerShareOfLand)).toBeLessThan(0.0001);
    } else {
      expect(entry.landCells).toBeGreaterThan(0);
      expect(entry.answeredLandCells).toBeLessThanOrEqual(entry.landCells);
    }
  });

  it('is mostly answered land with a plausible forest cover (this is the Duluth area)', () => {
    expect(entry.lidarAnswerShareOfLand).toBeGreaterThan(0.5);
    expect(entry.meanLandCover).toBeGreaterThan(0.2);
    expect(entry.meanLandCover).toBeLessThan(0.9);
  });
});
