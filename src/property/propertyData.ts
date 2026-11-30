/**
 * Loads the property layer's three baked files from `public/property/` (issue #55) and checks that they belong together and to
 * the map: the boundary parse is the contract's (`parseParcelsJson`, `parseParcelTable`); `propertyMismatch` is pure.
 */

import { gridMismatch } from '../scene/neighborhoodData';
import type { GridIdentity } from '../scene/gridSchema';
import { assetUrl } from '../scene/terrain';
import { parseParcelTable, parseParcelsJson, type ParcelTable, type ParcelsJson } from './contract';

export interface PropertyData {
  sidecar: ParcelsJson;
  table: ParcelTable;
  /** One lot index (or `NO_PARCEL`) per building record. */
  link: Uint32Array;
}

/** Null when the three files fit together and fit the terrain and the loaded buildings, else the plain reason. */
export function propertyMismatch(sidecar: ParcelsJson, table: ParcelTable, linkBytes: number, buildingCount: number, grid: GridIdentity): string | null {
  const g = gridMismatch(sidecar.grid, grid);
  if (g) return `the property files do not fit the terrain: ${g}`;
  if (sidecar.counts.parcels !== table.pin.length) return `the sidecar counts ${sidecar.counts.parcels} lots, the table has ${table.pin.length}`;
  if (sidecar.counts.owners !== table.owners.length) return `the sidecar counts ${sidecar.counts.owners} owners, the table has ${table.owners.length}`;
  if (linkBytes !== buildingCount * 4) return `the building link is ${linkBytes} bytes, the ${buildingCount} loaded buildings need ${buildingCount * 4}`;
  if (sidecar.counts.buildings !== buildingCount) return `the property files were baked for ${sidecar.counts.buildings} buildings, the map has ${buildingCount}`;
  return null;
}

/**
 * What the page says when `parcels.json` is not there (a clean checkout or the deployed site: the files are a local cache of public records,
 * git-ignored, built by `npm run refresh:property`). A static host answers a missing file with the page itself, so the type is told too.
 */
export function missingFilesMessage(status: number, contentType: string | null): string {
  return `the property files are not published on this site yet (parcels.json: HTTP ${status}, ${contentType ?? 'no type'}). Run npm run refresh:property to build the local cache.`;
}

const url = (file: string, sha?: string) => `${assetUrl(`property/${file}`)}${sha ? `?v=${sha.slice(0, 16)}` : ''}`;

export async function loadProperty(grid: GridIdentity, buildingCount: number): Promise<PropertyData> {
  const sres = await fetch(url('parcels.json'), { cache: 'no-cache' });
  // A static host (and the dev server) answers a missing file with the page itself: say so instead of a JSON parse error.
  if (!sres.ok || !(sres.headers.get('content-type') ?? '').includes('json')) throw new Error(missingFilesMessage(sres.status, sres.headers.get('content-type')));
  const sidecar = parseParcelsJson(await sres.json());
  const [tres, bres] = await Promise.all([fetch(url(sidecar.table.file, sidecar.table.sha256)), fetch(url(sidecar.buildings.file, sidecar.buildings.sha256))]);
  if (!tres.ok) throw new Error(`property table: HTTP ${tres.status}`);
  if (!bres.ok) throw new Error(`property building link: HTTP ${bres.status}`);
  const table = parseParcelTable(await tres.json());
  const buf = await bres.arrayBuffer();
  const bad = propertyMismatch(sidecar, table, buf.byteLength, buildingCount, grid);
  if (bad) throw new Error(bad);
  return { sidecar, table, link: new Uint32Array(buf) };
}
