// The page's own schemas, for the bakes. A bake parses the elevation sidecar it reads, and the file it is about to write, with the schema the
// page parses that file with (scripts/lib/bake-gate.mjs), so there is ONE declaration of each shape: the one in src/. Nothing is copied here.
//
// The page files import each other without a file extension (`from '../geo'`), which Vite resolves and plain Node does not. This module
// registers one resolve hook that finishes such a specifier with `.ts` (or `/index.ts`) when the importing file is under src/, then imports
// the page files. Node strips the types itself. The hook touches no other import: a bare package name (`three`, `zod`), a Node built-in and
// a file outside src/ resolve as they always did. three.js loads under Node (its classes are only constructed when the page runs).
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const srcUrl = new URL('../../src/', import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (relative && context.parentURL !== undefined && context.parentURL.startsWith(srcUrl.href) && !/\.[a-z]+$/i.test(specifier)) {
      for (const tail of ['.ts', '/index.ts']) {
        const candidate = new URL(specifier + tail, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const page = (file) => import(pathToFileURL(fileURLToPath(new URL(file, srcUrl))).href);

const terrain = await page('scene/terrain.ts');
const neighborhoods = await page('scene/neighborhoodData.ts');
const lines = await page('scene/lineData.ts');
const buildings = await page('scene/buildingData.ts');
const airports = await page('scene/airportData.ts');
const canopy = await page('scene/forest.ts');
const photo = await page('scene/photo.ts');
const extraLines = await page('scene/extraLineData.ts');

export const { TerrainJsonSchema, OuterTerrainJsonSchema } = terrain;
export const { NeighborhoodsJsonSchema } = neighborhoods;
export const { LinesJsonSchema } = lines;
export const { BuildingsJsonSchema, decodeBuildings } = buildings;
export const { AirportsJsonSchema } = airports;
export const { CanopyMapJsonSchema } = canopy;
export const { PhotoJsonSchema } = photo;
export const { WaysJsonSchema, TrailsJsonSchema, StreamsJsonSchema, StreetsJsonSchema } = extraLines;
