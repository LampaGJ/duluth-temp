import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { MIN_LICENCES, makeFinishLiquor, parseAttachments, parseMatters, parseWorkbook, pickRenewalMatter, pickWorkbook, serialiseLiquorFile, MATTERS_SINCE } from '../scripts/lib/liquor-licences.mjs';
import { pinOverpassPlaces, serialisePlaces } from '../scripts/lib/places.mjs';
import { PARCEL_MIN_ROWS, ParcelRowSchema, makeFinishParcels } from '../scripts/lib/property.mjs';
import { PROPERTY_OLD_FORMS, readPropertyPin } from '../scripts/lib/property-manifests.mjs';
import { FORFEIT_PAGE_SIZE, FeaturePageSchema, ForfeitFeatureSchema, MIN_FORFEITED, TaxFeatureSchema, makeFinishTaxForfeit } from '../scripts/lib/tax-forfeit.mjs';
import { codeHashes, type FinishFunction } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportRequest, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, sourceByKey, type Source } from '../scripts/lib/update/index.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';
import { parseWrapperArgs } from '../scripts/lib/update/wrapper.mjs';
import { type Cell, workbook } from './helpers/xlsx';

// The four property sources that moved onto the updater engine (issue #58, stage 2, item migrate-property-sources): county tax records, the council
// liquor list, OpenStreetMap named places and county lot records. No network: the transport answers from a synthetic recording, the sleeper is fake.
// Every party name, lot number and address here is invented (the real records are never committed).

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (text: string) => createHash('sha256').update(enc(text)).digest('hex');

type Answer = { status: number; json?: unknown; text?: string; bytes?: Uint8Array; type?: string };
type Recording = { note: string; answers: Record<string, Answer> };

/** A transport that answers from a recording by request label; an unrecorded request answers 404 (the service has no such page). */
function reader(rec: Recording, log: TransportRequest[] = []): EngineTransport {
  return async (req): Promise<TransportResponse> => {
    log.push(req);
    const a = rec.answers[req.request.label];
    if (a === undefined) return { status: 404, headers: {}, body: enc('no recording') };
    const body = a.bytes ?? enc(a.json !== undefined ? JSON.stringify(a.json) : (a.text ?? ''));
    return { status: a.status, headers: { 'content-type': a.type ?? 'application/json' }, body };
  };
}

const loadRecording = (name: string) => JSON.parse(readFileSync(join(repo, 'test/fixtures/update/recordings', `${name}.json`), 'utf8')) as Recording;
const answerText = (rec: Recording, label: string) => {
  const a = rec.answers[label];
  if (a === undefined) throw new Error(`no recorded answer ${label}`);
  return a.bytes !== undefined ? new TextDecoder().decode(a.bytes) : (a.text ?? JSON.stringify(a.json));
};
const json = (r: Recording, label: string) => r.answers[label]?.json as Record<string, unknown>;

const newRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'update-property-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  return root;
};

async function runOnce(source: Source, transport: EngineTransport, finish: FinishFunction, { root = newRoot(), runKey = 'property' }: { root?: string; runKey?: string } = {}) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests: 100 });
  const outcome = await updateViaEngine({ engine, source, io, runKey, date: '2026-11-30', recordSchema: null, finish, holdChanged: false, code: codeHashes(source, readRepo), root });
  const file = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null);
  return { outcome, root, pinned: file(source.outputs[0]?.path ?? ''), manifest: file(source.manifest?.path ?? ''), clock };
}

/** The function the registry entry names, imported the way scripts/update.mjs imports it. */
async function finishOf(source: Source): Promise<FinishFunction> {
  const ref = source.assembly?.finish;
  if (!ref) throw new Error(`${source.key} declares no finish function`);
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(repo, ref.path)).href)) as Record<string, FinishFunction>;
  const fn = mod[ref.name];
  if (typeof fn !== 'function') throw new Error(`${ref.path} exports no ${ref.name}`);
  return fn;
}

/** The real registry entry, its pages made small so a recording of a few records walks several pages (the output paths stay the registry's own). */
function small(key: string): Source {
  const s = structuredClone(sourceByKey(real, key));
  if (s.request.kind === 'counted-paged') s.request.pageSize = 3;
  if (s.request.kind === 'paged') s.request.pageSize = 2;
  return s;
}

const KEYS = ['tax-forfeit-county', 'liquor-council-list', 'places-osm', 'county-lots'] as const;
const OLD_FORM: Record<string, string> = {
  'tax-forfeit-county': 'duluth-tax-forfeit-inputs',
  'liquor-council-list': 'duluth-liquor-licences-inputs',
  'places-osm': 'duluth-places-inputs',
  'county-lots': 'duluth-parcels-inputs',
};

// ---- the synthetic liquor workbook -------------------------------------------------------------------------------------------------------------

const R = (row: number, cells: Record<string, Cell>) => ({ row, cells });
const LAYOUT = [
  R(1, { A: 'Liquor Licenses Up for Renewal 2099', B: null, C: null }),
  R(2, { A: null, B: null }),
  R(3, { A: 'On Sale Intoxicating Licensee Name', B: 'DBA' }),
  R(4, { A: 'Example Tavern Inc.', B: 'Example Tavern' }),
  R(5, { A: { inline: 'Sample Grill LLC  ' }, B: { inline: 'Sample Grill & Bar' }, C: null }),
  R(6, {}),
  R(7, { A: 'Off Sale Liecensee Name', B: 'DBA' }),
  R(8, { A: 'Demo Spirits Inc', B: 'Demo Spirits', C: '1 Example Ave' }),
];
const WORKBOOK = workbook({ rows: LAYOUT });
/** The council's file host serves an .xlsx with the Office content type (a binary answer: the engine hands the finish function no text for it). */
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const liquorRecording = (workbookBytes: Uint8Array = WORKBOOK, type = XLSX_TYPE): Recording => {
  const rec = loadRecording('property-liquor');
  rec.answers['the workbook'] = { status: 200, bytes: workbookBytes, type };
  return rec;
};

// ---- the synthetic county lot records ---------------------------------------------------------------------------------------------------------

const lot = (id: number) => ({
  attributes: {
    OBJECTID: id,
    COUNTY_PIN: `010-${String(id).padStart(4, '0')}-00010`,
    ANUMBERPRE: null,
    ANUMBER: 100 + id,
    ANUMBERSUF: null,
    ST_PRE_DIR: null,
    ST_NAME: 'EXAMPLE',
    ST_POS_TYP: 'ST',
    ST_POS_DIR: null,
    ZIP: 55802,
    OWNER_NAME: `EXAMPLE OWNER ${id}`,
    TAX_NAME: `EXAMPLE TAXPAYER ${id}`,
    TAX_ADD_L1: '1 SAMPLE WAY',
    TAX_ADD_L2: 'EXAMPLETOWN XX 00000',
    TAX_ADD_L3: null,
    TAX_ADD_L4: null,
    HOMESTEAD: 'N',
    EMV_LAND: 1000 + id,
    EMV_BLDG: 2000 + id,
    EMV_TOTAL: 3000 + 2 * id,
    YEAR_BUILT: 1900 + id,
    NUM_UNITS: 1,
    USECLASS1: 'Example class',
    SALE_DATE: null,
    SALE_VALUE: null,
    FIN_SQ_FT: 900 + id,
  },
  geometry: {
    rings: [
      [
        [-92.1, 46.8],
        [-92.1, 46.81],
        [-92.09, 46.81],
        [-92.1, 46.8],
      ],
    ],
  },
});
/** The county service in the shape it answers: an id list (not in order), then pages of three (the registry source is made small with `small`). */
function parcelsRecording(): Recording {
  const page = (ids: number[], more: boolean) => ({ objectIdFieldName: 'OBJECTID', fields: [], features: ids.map(lot), ...(more ? { exceededTransferLimit: true } : {}) });
  return {
    note: 'synthetic',
    answers: {
      'id list': { status: 200, json: { objectIdFieldName: 'OBJECTID', objectIds: [20, 11, 12, 14, 15, 21, 25] } },
      'page 1': { status: 200, json: page([11, 12, 14], true) },
      'page 2': { status: 200, json: page([15, 20, 21], true) },
      'page 3': { status: 200, json: page([25], false) },
    },
  };
}

// ---- what the old capture scripts wrote from the same recorded answers ---------------------------------------------------------------------

/** capture-tax-forfeit.mjs: each query read page by page with the strict schemas, stopped on a short page, written as one compact JSON object. */
function oldTax(rec: Recording): string {
  const readAll = (name: string, schema: z.ZodType<{ attributes: object }>) => {
    const out: object[] = [];
    for (let page = 1; ; page++) {
      const body = FeaturePageSchema.parse(JSON.parse(answerText(rec, `${name} page ${page}`)));
      for (const f of body.features) out.push(schema.parse(f).attributes);
      if (body.features.length === 0 || (body.features.length < 2 && body.exceededTransferLimit !== true)) break;
    }
    return out;
  };
  return JSON.stringify({ forfeited: readAll('forfeited', ForfeitFeatureSchema), tax: readAll('tax', TaxFeatureSchema) });
}

/** capture-liquor-licences.mjs: the newest renewal resolution with a workbook (three tries), the workbook, the liquor matters, one cache file. */
function oldLiquor(rec: Recording): string {
  const remaining = parseMatters(answerText(rec, 'the renewal search'));
  let matter = null;
  let workbookRef = null;
  for (let tried = 0; tried < 3; tried++) {
    matter = pickRenewalMatter(remaining);
    if (matter === null) break;
    remaining.splice(remaining.indexOf(matter), 1);
    workbookRef = pickWorkbook(parseAttachments(answerText(rec, `the attachments of matter ${matter.id}`)));
    if (workbookRef !== null) break;
  }
  if (matter === null || workbookRef === null) throw new Error('no workbook');
  const parsed = parseWorkbook(rec.answers['the workbook']?.bytes as Uint8Array);
  const matters = parseMatters(answerText(rec, 'the liquor matters'));
  return serialiseLiquorFile({
    format: 'duluth-liquor-licences',
    version: 1,
    matter: { id: matter.id, file: matter.file, date: matter.date, title: matter.title },
    attachment: { id: workbookRef.id, name: workbookRef.name },
    categories: parsed.categories,
    licences: parsed.licences,
    mattersSince: MATTERS_SINCE,
    matters,
  });
}

/** capture-places.mjs: the one answer pinned and written. */
const oldPlaces = (rec: Recording): string => serialisePlaces(pinOverpassPlaces(answerText(rec, 'overpass attempt 1')));

/** capture-parcels.mjs: every feature parsed with the strict row schema, ids strictly increasing, one line each, a newline after the last. */
function oldParcels(rec: Recording): string {
  const lines: string[] = [];
  let previous = 0;
  for (let page = 1; ; page++) {
    const body = JSON.parse(answerText(rec, `page ${page}`)) as { features: unknown[]; exceededTransferLimit?: boolean };
    for (const f of body.features) {
      const row = ParcelRowSchema.parse(f);
      if (!(row.attributes.OBJECTID > previous)) throw new Error('ids not in order');
      previous = row.attributes.OBJECTID;
      lines.push(JSON.stringify(row));
    }
    if (body.features.length === 0 || (body.features.length < 3 && body.exceededTransferLimit !== true)) break;
  }
  return `${lines.join('\n')}\n`;
}

const placesFinish = await finishOf(sourceByKey(real, 'places-osm'));

// What each source needs to run: the recording, the old script's bytes from it, and the finish function with the floor of a small recording.
type Case = { key: (typeof KEYS)[number]; rec: () => Recording; old: (r: Recording) => string; finish: () => FinishFunction; records: number };
const CASES: Case[] = [
  { key: 'tax-forfeit-county', rec: () => loadRecording('property-tax-forfeit'), old: oldTax, finish: () => makeFinishTaxForfeit({ minForfeited: 1 }), records: 6 },
  { key: 'liquor-council-list', rec: () => liquorRecording(), old: oldLiquor, finish: () => makeFinishLiquor({ minLicences: 1 }), records: 3 },
  { key: 'places-osm', rec: () => loadRecording('property-places'), old: oldPlaces, finish: () => placesFinish, records: 3 },
  { key: 'county-lots', rec: () => parcelsRecording(), old: oldParcels, finish: () => makeFinishParcels({ minRows: 1 }), records: 7 },
];

describe('the four sources are registered as migrated, in the files the deploy caches', () => {
  it('declares viaUpdater with a finish function that exists, and keeps each manifest and cache path it had', async () => {
    const wrong: string[] = [];
    const paths: Record<string, string[]> = {};
    for (const key of KEYS) {
      const s = sourceByKey(real, key);
      if (!s.viaUpdater) wrong.push(`${key}: viaUpdater`);
      if (s.assembly?.finish === null || s.assembly?.finish === undefined) wrong.push(`${key}: no finish`);
      await finishOf(s).catch((err: unknown) => wrong.push(`${key}: ${String(err)}`));
      paths[key] = [s.manifest?.path ?? '', ...s.outputs.map((o) => `${o.store}:${o.path}`)];
    }
    expect(wrong).toEqual([]);
    expect(paths).toEqual({
      'tax-forfeit-county': ['data/raw/tax-forfeit-inputs.json', 'cache:data/cache/tax-forfeit.json'],
      'liquor-council-list': ['data/raw/liquor-licences-inputs.json', 'cache:data/cache/liquor-licences.json'],
      'places-osm': ['data/raw/places-inputs.json', 'cache:data/cache/places-osm.json'],
      'county-lots': ['data/raw/parcels-inputs.json', 'cache:data/cache/parcels-stlouis.ndjson'],
    });
  });

  it('names the updater form for each manifest, which the real run of 2026-11-30 wrote, and keeps the old form readable and named for the refresh list', () => {
    expect(KEYS.map((k) => sourceByKey(real, k).manifest?.form)).toEqual(KEYS.map(() => 'duluth-updater-inputs'));
    expect(KEYS.map((k) => PROPERTY_OLD_FORMS[k])).toEqual(KEYS.map((k) => OLD_FORM[k]));
    // Where the manifest is on disk (a clean checkout has it too: manifests are committed), its form is the one the registry names.
    const onDisk = KEYS.map((k) => {
      const text = readRepo(sourceByKey(real, k).manifest?.path ?? '');
      return text === null ? null : (JSON.parse(text) as { format: string }).format;
    });
    expect(onDisk.filter((f) => f !== null && f !== 'duluth-updater-inputs')).toEqual([]);
  });
});

describe('the engine path writes the bytes the capture scripts wrote from the same recorded answers', () => {
  it('pins each of the four sources byte for byte, twice, with the capture date and no answer header', async () => {
    const results: Record<string, unknown> = {};
    for (const c of CASES) {
      const source = small(c.key);
      const rec = c.rec();
      const a = await runOnce(source, reader(rec), c.finish());
      const b = await runOnce(source, reader(rec), c.finish());
      const expected = c.old(rec);
      results[c.key] = {
        outcome: a.outcome.outcome,
        error: a.outcome.error,
        sameAsScript: a.pinned === expected,
        sameTwice: a.pinned === b.pinned && a.manifest === b.manifest,
        sha: a.outcome.sha256 === sha(expected),
        records: a.outcome.records,
        noHeader: !/osm3s|2099-01-01T00|timestamp/.test(`${a.pinned}${a.manifest}`),
      };
    }
    const good = (records: number) => ({ outcome: 'pinned', error: null, sameAsScript: true, sameTwice: true, sha: true, records, noHeader: true });
    expect(results).toEqual(Object.fromEntries(CASES.map((c) => [c.key, good(c.records)])));
  });

  it('writes the formats the scripts wrote: one compact JSON line, the council cache, a header and a place a line, one lot a line', async () => {
    const out = Object.fromEntries(await Promise.all(CASES.map(async (c) => [c.key, (await runOnce(small(c.key), reader(c.rec()), c.finish())).pinned ?? ''])));
    const tax = out['tax-forfeit-county'] as string;
    expect(tax.startsWith('{"forfeited":[{"PRCL_NBR":"010-0001-00010","Ownership":"Tax Forfeit"}')).toBe(true);
    expect(tax.endsWith('"PRJ_FORF_YR":3000}]}')).toBe(true);
    expect((out['liquor-council-list'] as string).startsWith('{\n  "format": "duluth-liquor-licences",\n  "version": 1,\n  "matter": {"id":9901,')).toBe(true);
    const places = (out['places-osm'] as string).split('\n');
    expect(places[0]).toBe('{"format":"duluth-places-osm","version":1,"places":[');
    // nodes before ways, each by id; the unnamed node and the bench are dropped; the name is trimmed
    expect(places.slice(1, 4).map((l) => (JSON.parse(l.replace(/,$/, '')) as { id: number }).id)).toEqual([10, 20, 30]);
    const lots = (out['county-lots'] as string).split('\n');
    expect([lots.length, lots[7], lots[0]?.startsWith('{"attributes":{"OBJECTID":11,"COUNTY_PIN":"010-0011-00010"')]).toEqual([8, '', true]);
  });

  it('gives the finish function the staged bytes of a binary answer (the workbook), whatever content type the host named', async () => {
    const same = await Promise.all(
      [XLSX_TYPE, 'application/octet-stream', 'text/plain'].map(
        async (type) => (await runOnce(small('liquor-council-list'), reader(liquorRecording(WORKBOOK, type)), makeFinishLiquor({ minLicences: 1 }))).pinned,
      ),
    );
    expect(new Set(same).size).toBe(1);
    expect(same[0]).toBe(oldLiquor(liquorRecording()));
  });
});

describe('the floors the capture scripts kept: a too-small answer is refused, naming the source', () => {
  it('refuses fewer forfeited lots than the floor, and pins a recording at the floor with the registry function', async () => {
    const source = small('tax-forfeit-county');
    const refused = await runOnce(source, reader(loadRecording('property-tax-forfeit')), await finishOf(source));
    expect(refused.outcome.outcome).toBe('invalid');
    expect(refused.outcome.error).toMatch(new RegExp(`^tax-forfeit-county: batch 3 \\(tax page 2\\): field \\(answers\\): .*only 3 .*expected at least ${MIN_FORFEITED}`));
    expect([refused.pinned, refused.manifest]).toEqual([null, null]);
    const lotNo = (i: number) => `010-${String(i).padStart(4, '0')}-00010`;
    const rows = Array.from({ length: MIN_FORFEITED }, (_, i) => ({ attributes: { PRCL_NBR: lotNo(i), Ownership: 'Tax Forfeit' } }));
    const big: Recording = { note: 'x', answers: { 'forfeited page 1': { status: 200, json: { features: rows } }, 'tax page 1': { status: 200, json: { features: [] } } } };
    const wide = structuredClone(sourceByKey(real, 'tax-forfeit-county'));
    const ok = await runOnce(wide, reader(big), await finishOf(wide));
    expect([ok.outcome.outcome, ok.outcome.records, FORFEIT_PAGE_SIZE]).toEqual(['pinned', MIN_FORFEITED, 2000]);
  });

  it('refuses fewer licences than the floor, and pins a workbook at the floor with the registry function', async () => {
    const source = small('liquor-council-list');
    const refused = await runOnce(source, reader(liquorRecording()), await finishOf(source));
    expect(refused.outcome.outcome).toBe('invalid');
    expect(refused.outcome.error).toMatch(new RegExp(`^liquor-council-list: batch \\d+ \\(the liquor matters\\): field \\(answers\\): only 3 licences .*expected at least ${MIN_LICENCES}`));
    const rows = [R(1, { A: 'On Sale Licensee Name', B: 'DBA' }), ...Array.from({ length: MIN_LICENCES }, (_, i) => R(2 + i, { A: `Example Licensee ${i}`, B: `Example Trade ${i}` }))];
    const ok = await runOnce(source, reader(liquorRecording(workbook({ rows }))), await finishOf(source));
    expect([ok.outcome.outcome, ok.outcome.records]).toEqual(['pinned', MIN_LICENCES]);
  });

  it('refuses fewer lots than the floor, naming the source (the real floor is not met by a recording of seven)', async () => {
    const source = small('county-lots');
    const refused = await runOnce(source, reader(parcelsRecording()), await finishOf(source));
    expect(refused.outcome.outcome).toBe('invalid');
    expect(refused.outcome.error).toMatch(new RegExp(`^county-lots: batch 3 \\(page 3\\): field \\(answers\\): only 7 rows .*expected at least ${PARCEL_MIN_ROWS}`));
    expect([refused.pinned, refused.manifest]).toEqual([null, null]);
  });
});

describe('a changed answer stops the source, naming it, and pins nothing', () => {
  const edit = async (key: string, rec: Recording, change: (r: Recording) => void) => {
    change(rec);
    const source = small(key);
    const finish = key === 'places-osm' ? await finishOf(source) : CASES.find((c) => c.key === key)!.finish();
    return runOnce(source, reader(rec), finish);
  };
  const features = (r: Recording, label: string) => (json(r, label)?.features as { attributes: Record<string, unknown> }[]) ?? [];
  const none = (run: { pinned: string | null; manifest: string | null }) => expect([run.pinned, run.manifest]).toEqual([null, null]);

  it('lots: an ids list that does not match the ids received, in count or in value', async () => {
    const shorter = await edit('county-lots', parcelsRecording(), (r) => {
      json(r, 'id list')!.objectIds = [11, 12, 14, 15, 20, 21];
    });
    expect(shorter.outcome.outcome).toBe('invalid');
    expect(shorter.outcome.error).toMatch(/^county-lots: batch 3 \(page 3\): field OBJECTID: 7 features came back, the service listed 6 ids/);
    const other = await edit('county-lots', parcelsRecording(), (r) => {
      json(r, 'id list')!.objectIds = [11, 12, 14, 15, 20, 21, 26];
    });
    expect(other.outcome.error).toMatch(/^county-lots: batch 3 \(page 3\): field OBJECTID: the ids that came back are not the ones the service listed/);
    none(shorter);
    none(other);
  });

  it('lots: a page the service does not answer stops the engine at that batch', async () => {
    const run = await edit('county-lots', parcelsRecording(), (r) => {
      delete r.answers['page 2'];
    });
    expect(run.outcome.outcome).toBe('stopped');
    expect(run.outcome.error).toMatch(/^county-lots: batch 2 \(page 2\): the host answered 404/);
    none(run);
  });

  it('lots: a renamed field and an extra attribute fail the strict row, naming the page and the lot', async () => {
    const renamed = await edit('county-lots', parcelsRecording(), (r) => {
      const a = features(r, 'page 2')[0]!.attributes;
      a.ZIPCODE = a.ZIP;
      delete a.ZIP;
    });
    expect(renamed.outcome.outcome).toBe('invalid');
    expect(renamed.outcome.error).toMatch(/^county-lots: batch 3 \(page 3\): field \(answers\): page 2 .*OBJECTID 15/);
    expect(renamed.outcome.error).toMatch(/ZIPCODE/);
    expect(renamed.outcome.error).toMatch(/attributes\.ZIP\b/);
    const extra = await edit('county-lots', parcelsRecording(), (r) => {
      features(r, 'page 1')[1]!.attributes.last_edited_user = 'someone';
    });
    expect(extra.outcome.error).toMatch(/^county-lots: batch 3 \(page 3\): field \(answers\): page 1 [\s\S]*Unrecognized key: "last_edited_user"/);
    none(renamed);
    none(extra);
  });

  it('lots: ids that are not in order stop the capture', async () => {
    const run = await edit('county-lots', parcelsRecording(), (r) => {
      const page = json(r, 'page 2')!;
      page.features = [...(page.features as unknown[])].reverse();
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^county-lots: .*(OBJECTID 20 does not come after 21|ids that came back are not the ones)/);
  });

  it('tax: a renamed field and an extra attribute fail the strict schemas, naming the query and the page', async () => {
    const renamed = await edit('tax-forfeit-county', loadRecording('property-tax-forfeit'), (r) => {
      const a = features(r, 'tax page 2')[0]!.attributes;
      a.PRJ_FORF_YEAR = a.PRJ_FORF_YR;
      delete a.PRJ_FORF_YR;
    });
    expect(renamed.outcome.outcome).toBe('invalid');
    expect(renamed.outcome.error).toMatch(/^tax-forfeit-county: batch 3 \(tax page 2\): field \(answers\): [\s\S]*tax page 2/);
    expect(renamed.outcome.error).toMatch(/PRJ_FORF_YEAR/);
    const extra = await edit('tax-forfeit-county', loadRecording('property-tax-forfeit'), (r) => {
      features(r, 'forfeited page 1')[0]!.attributes.created_user = 'someone';
    });
    expect(extra.outcome.error).toMatch(/^tax-forfeit-county: batch 3 \(tax page 2\): field \(answers\): [\s\S]*forfeited page 1[\s\S]*Unrecognized key: "created_user"/);
    none(renamed);
    none(extra);
  });

  it('tax: an answer with no features list and a service error stop the capture', async () => {
    const noList = await edit('tax-forfeit-county', loadRecording('property-tax-forfeit'), (r) => {
      r.answers['tax page 1'] = { status: 200, json: { error: { code: 400, message: 'Invalid query' } } };
    });
    expect(noList.outcome.error).toMatch(/^tax-forfeit-county: batch 2 \(tax page 1\): the plan (stopped|could not read).*(features|error)/);
    none(noList);
  });

  it('liquor: a workbook whose layout changed stops the capture, naming the source and the sheet row', async () => {
    const changed = workbook({ rows: [...LAYOUT, R(9, { A: 'Another Tavern Inc.', B: 'Another Tavern', E: 'a new column' })] });
    const run = await edit('liquor-council-list', liquorRecording(changed), () => undefined);
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^liquor-council-list: batch \d+ \(the liquor matters\): field \(answers\): the workbook could not be read: sheet row 9: a filled cell in column E/);
    const notAWorkbook = await edit('liquor-council-list', liquorRecording(enc('<html>not a zip</html>')), () => undefined);
    expect(notAWorkbook.outcome.error).toMatch(/^liquor-council-list: .*the workbook could not be read: .*zip/);
    none(run);
    none(notAWorkbook);
  });

  it('liquor: a renewal matter that is not found, and a newest one with no workbook among three tries, stop the capture', async () => {
    const none1 = await edit('liquor-council-list', liquorRecording(), (r) => {
      (json(r, 'the renewal search') as unknown as { MatterTypeName: string }[]).forEach((m) => (m.MatterTypeName = 'Agenda Item'));
    });
    expect(none1.outcome.outcome).toBe('stopped');
    expect(none1.outcome.error).toMatch(/^liquor-council-list: batch 0 \(the renewal search\): the plan stopped: no liquor licence renewal resolution with a workbook was found/);
    const noWorkbook = await edit('liquor-council-list', liquorRecording(), (r) => {
      r.answers['the attachments of matter 9901'] = { status: 200, json: [] };
    });
    expect(noWorkbook.outcome.error).toMatch(/^liquor-council-list: .*no liquor licence renewal resolution with a workbook was found/);
    none(none1);
    none(noWorkbook);
  });

  it('liquor: a renamed field and an extra attribute in a council answer fail the strict schemas, naming the source', async () => {
    const extra = await edit('liquor-council-list', liquorRecording(), (r) => {
      (json(r, 'the renewal search') as unknown as Record<string, unknown>[])[0]!.MatterEMailPrimary = 'staff@example.invalid';
    });
    expect(extra.outcome.outcome).toBe('stopped');
    expect(extra.outcome.error).toMatch(/^liquor-council-list: batch 0 \(the renewal search\): the plan could not read the answer: [\s\S]*MatterEMailPrimary/);
    const renamed = await edit('liquor-council-list', liquorRecording(), (r) => {
      const m = (json(r, 'the liquor matters') as unknown as Record<string, unknown>[])[0]!;
      m.MatterIntro = m.MatterIntroDate;
      delete m.MatterIntroDate;
    });
    expect(renamed.outcome.error).toMatch(/^liquor-council-list: batch \d+ \(the liquor matters\): [\s\S]*MatterIntroDate/);
    none(extra);
    none(renamed);
  });

  it('places: an Overpass answer with no elements, a partial answer, an element with an editor field and a renamed field', async () => {
    const empty = await edit('places-osm', loadRecording('property-places'), (r) => {
      json(r, 'overpass attempt 1')!.elements = [];
    });
    expect(empty.outcome.outcome).toBe('invalid');
    expect(empty.outcome.error).toMatch(/^places-osm: batch 0 \(overpass attempt 1\): field \(answers\): [\s\S]*the answer holds no place/);
    const partial = await edit('places-osm', loadRecording('property-places'), (r) => {
      json(r, 'overpass attempt 1')!.remark = 'runtime error: Query timed out';
    });
    expect(partial.outcome.error).toMatch(/^places-osm: batch 0 \(overpass attempt 1\): field elements: the answer is partial/);
    const editor = await edit('places-osm', loadRecording('property-places'), (r) => {
      (json(r, 'overpass attempt 1')!.elements as Record<string, unknown>[])[1]!.user = 'someone';
    });
    expect(editor.outcome.error).toMatch(/^places-osm: batch 0 \(overpass attempt 1\): field \(answers\): [\s\S]*Unrecognized key: "user"/);
    const renamed = await edit('places-osm', loadRecording('property-places'), (r) => {
      const e = (json(r, 'overpass attempt 1')!.elements as Record<string, unknown>[])[1]!;
      e.tag = e.tags;
      delete e.tags;
    });
    expect(renamed.outcome.error).toMatch(/^places-osm: batch 0 \(overpass attempt 1\): field \(answers\): /);
    expect(renamed.outcome.error).toMatch(/Unrecognized key: "tag"/);
    for (const run of [empty, partial, editor, renamed]) none(run);
  });
});

describe('the manifest the engine writes is read back by the property readers', () => {
  it('gives the capture date, hash, size and record count of the pinned file, for each of the four, from a scratch directory', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const root = newRoot();
      mkdirSync(join(root, 'data/raw'), { recursive: true });
      // The real registry entry (its own output and manifest paths) with its pages made small.
      const run = await runOnce(small(c.key), reader(c.rec()), c.finish(), { root });
      const pin = readPropertyPin(run.manifest ?? '', c.key);
      const bytes = enc(run.pinned ?? '');
      seen[c.key] = { ...pin, matches: pin.sha256 === sha(run.pinned ?? '') && pin.bytes === bytes.length };
    }
    const reg = (k: string) => sourceByKey(real, k);
    expect(seen).toEqual(
      Object.fromEntries(
        CASES.map((c) => [
          c.key,
          {
            form: 'updater',
            file: reg(c.key).outputs[0]!.path,
            capturedOn: '2026-11-30',
            sha256: sha(c.old(c.rec())),
            bytes: enc(c.old(c.rec())).length,
            records: c.records,
            credit: reg(c.key).credit,
            licence: reg(c.key).terms,
            sourceText: null,
            matches: true,
          },
        ]),
      ),
    );
    // and the updater manifest of each is its own strict form
    const m = parseInputsManifest((await runOnce(small('places-osm'), reader(loadRecording('property-places')), placesFinish)).manifest ?? '', 'manifest', 'duluth-updater-inputs');
    expect(m).toMatchObject({ source: 'places-osm', file: 'data/cache/places-osm.json', code: { schema: sha(readRepo('scripts/lib/places.mjs') ?? '') } });
  });
});

describe('the capture scripts are thin wrappers over the updater', () => {
  const SCRIPTS: Record<string, string[]> = {
    'scripts/capture-tax-forfeit.mjs': ['tax-forfeit-county'],
    'scripts/capture-liquor-licences.mjs': ['liquor-council-list'],
    'scripts/capture-places.mjs': ['places-osm'],
    'scripts/capture-parcels.mjs': ['county-lots'],
  };

  it('read the arguments the old scripts took, and refuse what they refused', () => {
    for (const [script, keys] of Object.entries(SCRIPTS)) {
      expect(parseWrapperArgs(['--date', '2026-11-30'], keys), script).toEqual({ date: '2026-11-30', update: false, only: keys });
      expect(parseWrapperArgs(['--date', '2026-11-30', '--update'], keys), script).toEqual({ date: '2026-11-30', update: true, only: keys });
      for (const argv of [[], ['--date', '30 Nov'], ['--date', '2026-11-30', '--only', 'no-such-key'], ['--date', '2026-11-30', '--bogus']])
        expect(parseWrapperArgs(argv, keys), `${script} ${argv.join(' ')}`).toMatchObject({ error: expect.any(String) });
    }
  });

  it('name exactly their own registry source key (the one they hand the updater with --only)', () => {
    const missing = Object.entries(SCRIPTS).filter(([script, keys]) => !(readRepo(script) ?? '').includes(`const KEYS = ${JSON.stringify(keys).replace(/"/g, "'").replace(/,/g, ', ')};`));
    expect(missing.map(([s]) => s)).toEqual([]);
  });

  it('keep no paging loop, no retry loop and no fetch of their own', () => {
    const offenders: string[] = [];
    for (const script of Object.keys(SCRIPTS)) {
      const code = (readRepo(script) ?? '')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//'))
        .join('\n');
      for (const re of [/\bresultOffset\b/, /\bfetchBytes\b/, /\bfetch\(/, /for \(let (page|attempt|offset)/, /\bsleep\b/, /writeFileSync|renameSync/])
        if (re.test(code)) offenders.push(`${script}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });
});
