/**
 * Loads the property layer's three baked files from `public/property/` (issue #55) and checks that they belong together and to
 * the map: the boundary parse is the contract's (`parseParcelsJson`, `parseParcelTable`); `propertyMismatch` is pure.
 */

import { gridMismatch } from '../scene/neighborhoodData';
import type { GridIdentity } from '../scene/gridSchema';
import { assetUrl } from '../scene/terrain';
import { parseChangesJson, parseParcelTable, parseParcelsJson, parsePremisesJson, type ChangesJson, type ParcelTable, type ParcelsJson, type PremisesJson } from './contract';

export interface PropertyData {
  sidecar: ParcelsJson;
  table: ParcelTable;
  /** One lot index (or `NO_PARCEL`) per building record. */
  link: Uint32Array;
  /** The detected changes (issue #56); null when `changes.json` is absent or does not belong to these files (then `changesNote` says why, or is null for a plain absence). */
  changes: ChangesJson | null;
  changesNote: string | null;
  /** The council's liquor licences placed on lots (issue #57); null when the sidecar names no premises file or it does not belong to these files (then `premisesNote` says why). */
  premises: PremisesJson | null;
  premisesNote: string | null;
}

/** The newest capture date of the sidecar's sources (its own capture date when it has no cache block). */
const newestCapture = (sidecar: ParcelsJson): string => (sidecar.cache ? sidecar.cache.sources.map((s) => s.capturedOn).reduce((a, b) => (b > a ? b : a), '') : sidecar.capturedOn);

/** Null when the changes file was made for the capture the property files hold, else the plain reason (the two dates). Pure. */
export function changesMismatch(sidecar: ParcelsJson, changes: ChangesJson): string | null {
  const own = newestCapture(sidecar);
  if (changes.generatedFrom.capturedOn !== own) return `the changes file is for the capture of ${changes.generatedFrom.capturedOn}, the property files are from ${own}`;
  return null;
}

/**
 * Null when the premises file belongs to the lot table, else the plain reason: every placed licence names a primary row of the table (not a further piece of a lot), and the
 * category names are the table's own, in its order. Pure.
 */
export function premisesMismatch(premises: PremisesJson, table: ParcelTable): string | null {
  if (table.liquorCategories === undefined) return 'the lot table has no liquor columns';
  if (JSON.stringify(premises.categories) !== JSON.stringify(table.liquorCategories)) return 'the premises file and the lot table list different licence categories';
  for (const l of premises.licences) {
    if (l.lot < 0) continue;
    if (l.lot >= table.pin.length) return `a licence is on lot ${l.lot}, the table has ${table.pin.length} rows`;
    if (table.piece?.[l.lot] === 1) return `a licence is on row ${l.lot}, which is a further piece of a lot and not its primary row`;
  }
  return null;
}

/** Null when the three files fit together and fit the terrain and the loaded buildings, else the plain reason. */
export function propertyMismatch(sidecar: ParcelsJson, table: ParcelTable, linkBytes: number, buildingCount: number, grid: GridIdentity): string | null {
  const g = gridMismatch(sidecar.grid, grid);
  if (g) return `the property files do not fit the terrain: ${g}`;
  if (sidecar.counts.parcels !== table.pin.length) return `the sidecar counts ${sidecar.counts.parcels} lots, the table has ${table.pin.length}`;
  if (sidecar.counts.owners !== table.owners.length) return `the sidecar counts ${sidecar.counts.owners} owners, the table has ${table.owners.length}`;
  if (sidecar.counts.features !== undefined && sidecar.counts.features !== table.pin.length) return `the sidecar counts ${sidecar.counts.features} features, the table has ${table.pin.length} rows`;
  if (sidecar.counts.lots !== undefined && table.piece !== undefined) {
    const lots = table.piece.reduce<number>((n, p) => n + (p === 0 ? 1 : 0), 0);
    if (lots !== sidecar.counts.lots) return `the sidecar counts ${sidecar.counts.lots} lots, the table has ${lots}`;
  }
  if (linkBytes !== buildingCount * 4) return `the building link is ${linkBytes} bytes, the ${buildingCount} loaded buildings need ${buildingCount * 4}`;
  if (sidecar.counts.buildings !== buildingCount) return `the property files were baked for ${sidecar.counts.buildings} buildings, the map has ${buildingCount}`;
  return null;
}

/**
 * What the page says when `parcels.json` is not there (a clean checkout, or a deploy that did not build them: the files are not stored in this repository, they
 * are built by `npm run refresh:property`, locally or by the deploy workflow). A static host answers a missing file with the page itself, so the type is told too.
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
  const [tres, bres, changesResult, premisesFetch] = await Promise.all([
    fetch(url(sidecar.table.file, sidecar.table.sha256)),
    fetch(url(sidecar.buildings.file, sidecar.buildings.sha256)),
    loadChanges(sidecar),
    fetchPremises(sidecar),
  ]);
  if (!tres.ok) throw new Error(`property table: HTTP ${tres.status}`);
  if (!bres.ok) throw new Error(`property building link: HTTP ${bres.status}`);
  const table = parseParcelTable(await tres.json());
  const buf = await bres.arrayBuffer();
  const bad = propertyMismatch(sidecar, table, buf.byteLength, buildingCount, grid);
  if (bad) throw new Error(bad);
  const premisesResult = premisesFetch.premises === null ? premisesFetch : { premises: premisesFetch.premises, note: premisesMismatch(premisesFetch.premises, table) };
  const premises = premisesResult.note === null ? premisesResult.premises : null;
  if (premisesResult.note !== null) console.warn(`The licensed premises were left out (${premisesResult.note}).`);
  return { sidecar, table, link: new Uint32Array(buf), changes: changesResult.changes, changesNote: changesResult.note, premises, premisesNote: premisesResult.note };
}

/**
 * The licensed premises (issue #57), read beside the property files when the sidecar names them. Like the changes file, a failure here leaves the premises out with its reason and
 * does not stop the rest of the layer.
 */
async function fetchPremises(sidecar: ParcelsJson): Promise<{ premises: PremisesJson | null; note: string | null }> {
  if (sidecar.premises === undefined) return { premises: null, note: null };
  try {
    const res = await fetch(url(sidecar.premises.file, sidecar.premises.sha256));
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return { premises: null, note: `premises.json: HTTP ${res.status}` };
    return { premises: parsePremisesJson(await res.json()), note: null };
  } catch (err) {
    return { premises: null, note: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * The detected changes, read beside the property files. A missing file (the static host answers with the page itself) is not an error: the page then says
 * the list is not available. A file that does not parse, or was made for another capture, is left out with its reason, so the rest of the layer still works.
 */
async function loadChanges(sidecar: ParcelsJson): Promise<{ changes: ChangesJson | null; note: string | null }> {
  try {
    const res = await fetch(url('changes.json'), { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return { changes: null, note: null };
    const changes = parseChangesJson(await res.json());
    const bad = changesMismatch(sidecar, changes);
    return bad ? { changes: null, note: bad } : { changes, note: null };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`The property changes could not be read (${reason}).`);
    return { changes: null, note: reason };
  }
}
