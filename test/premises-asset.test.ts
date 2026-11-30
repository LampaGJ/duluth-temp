import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { LIQUOR_PLACED_METHODS, parseParcelTable, parseParcelsJson, parsePremisesJson, type ParcelTable, type ParcelsJson, type PremisesJson } from '../src/property/contract';
import { readPropertyPin } from '../scripts/lib/property-manifests.mjs';
import { premisesMismatch } from '../src/property/propertyData';

// The liquor part of the derived property files (issue #57): public/property/premises.json and the liquor columns of the lot table, read the way the page reads them.
// They are a git-ignored local cache like the other baked files, so this suite is skipped, under a title that says so, where they are not built.

const root = join(__dirname, '..');
const FILES = ['public/property/parcels.json', 'public/property/parcels-table.json', 'public/property/premises.json'];
const present = FILES.every((f) => existsSync(join(root, f)));
const title = present
  ? 'the local premises file and the liquor columns of the lot table'
  : 'the local premises file is not built here, so its checks are skipped (run npm run refresh:property to build it)';
const textOf = (rel: string) => readFileSync(join(root, rel), 'utf8');
const sha = (rel: string) =>
  createHash('sha256')
    .update(readFileSync(join(root, rel)))
    .digest('hex');

describe.skipIf(!present)(title, () => {
  let sidecar: ParcelsJson;
  let table: ParcelTable;
  let premises: PremisesJson;

  beforeAll(() => {
    sidecar = parseParcelsJson(JSON.parse(textOf('public/property/parcels.json')));
    table = parseParcelTable(JSON.parse(textOf('public/property/parcels-table.json')));
    premises = parsePremisesJson(JSON.parse(textOf('public/property/premises.json')));
  });

  it('is named by the sidecar with its size and sha256, and the sidecar counts what the file holds', () => {
    expect(sidecar.premises?.file).toBe('premises.json');
    expect(sidecar.premises?.sha256).toBe(sha('public/property/premises.json'));
    expect(sidecar.premises?.bytes).toBe(readFileSync(join(root, 'public/property/premises.json')).length);
    const by = (m: string) => premises.licences.filter((l) => l.method === m).length;
    expect(sidecar.liquor?.licences).toBe(premises.licences.length);
    expect(sidecar.liquor?.byMethod).toEqual({ address: by('address'), 'place-name': by('place-name'), 'matter-address': by('matter-address') });
    expect(sidecar.liquor?.ambiguous).toBe(by('ambiguous'));
    expect(sidecar.liquor?.unmatched).toBe(by('unmatched'));
    expect(by('address') + by('place-name') + by('matter-address') + by('ambiguous') + by('unmatched')).toBe(premises.licences.length);
  });

  it('comes from the council list the manifest pins: the matter, the licence count, and no name in the manifest', () => {
    const text = textOf('data/raw/liquor-licences-inputs.json');
    // The manifest (either form) pins the cache file, its hash and its licence count; the matter is read from the pinned file the hash vouches for.
    const manifest = readPropertyPin(text, 'liquor-council-list');
    const pinned = textOf(manifest.file);
    expect(sha(manifest.file)).toBe(manifest.sha256);
    const matter = (JSON.parse(pinned) as { matter: { file: string; date: string } }).matter;
    expect(premises.matter).toEqual({ file: matter.file, date: matter.date });
    expect(premises.licences.length).toBe(manifest.records);
    expect(sidecar.liquor?.matter).toEqual(premises.matter);
    expect(sidecar.inputs?.[manifest.file]).toBe(manifest.sha256);
    const named = premises.licences.filter((l) => (l.trade !== '' && text.includes(l.trade)) || text.includes(l.licensee)).length;
    expect(named).toBe(0);
  });

  it('belongs to the lot table: every placed licence is on a primary row of a City of Duluth lot, and the categories are the table’s', () => {
    expect(premisesMismatch(premises, table)).toBeNull();
    const notDuluth = premises.licences.filter((l) => l.lot >= 0 && !(table.pin[l.lot] ?? '').startsWith('010-')).length;
    expect(notDuluth).toBe(0);
    expect(premises.licences.every((l) => (LIQUOR_PLACED_METHODS as readonly string[]).includes(l.method) === l.lot >= 0)).toBe(true);
  });

  it('puts on every row of the table the licence count and category mask of its lot, a piece the same as its primary row', () => {
    const count = new Map<string, number>();
    const mask = new Map<string, number>();
    for (const l of premises.licences) {
      if (l.lot < 0) continue;
      const pin = table.pin[l.lot] ?? '';
      count.set(pin, (count.get(pin) ?? 0) + 1);
      mask.set(pin, (mask.get(pin) ?? 0) | (1 << l.category));
    }
    let wrong = 0;
    let withLicence = 0;
    for (let i = 0; i < table.pin.length; i++) {
      const pin = table.pin[i] ?? '';
      if ((table.liquor?.[i] ?? 0) !== (count.get(pin) ?? 0) || (table.liquorTypes?.[i] ?? 0) !== (mask.get(pin) ?? 0)) wrong++;
      if (table.piece?.[i] !== 1 && (table.liquor?.[i] ?? 0) > 0) withLicence++;
    }
    expect(wrong).toBe(0);
    expect(withLicence).toBe(sidecar.liquor?.lots);
    expect(table.liquorCategories).toEqual(premises.categories);
  });

  it('keeps every placed point inside the grid it is drawn on, give or take a lot’s own size', () => {
    const w = sidecar.grid.width * 8;
    const h = sidecar.grid.height * 8;
    const outside = premises.licences.filter((l) => l.point !== null && (l.point[0] < -80 || l.point[0] > w + 80 || l.point[1] < -80 || l.point[1] > h + 80)).length;
    expect(outside).toBe(0);
  });

  it('lists the sources in the sidecar’s cache block and credits OpenStreetMap contributors', () => {
    const names = (sidecar.cache?.sources ?? []).map((s) => s.name);
    expect(names).toContain('liquor licences');
    expect(names).toContain('named places');
    expect(sidecar.credits.some((c) => c.includes('© OpenStreetMap contributors'))).toBe(true);
  });
});
