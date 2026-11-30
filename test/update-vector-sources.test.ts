import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseAirportFile, parseOverpassAirport, reducedAirportText } from '../scripts/lib/areas.mjs';
import { AIRPORTS_BOX, AIRPORTS_QUERY } from '../scripts/lib/airports-capture.mjs';
import { BRIDGES_QUERY, LINES_BOX, LINES_TIGER_FILES, LINES_TIGER_LAYERS } from '../scripts/lib/lines-capture.mjs';
import { AREAS_BOX, PLACES_CENSUS_FILES, streetNamesOfQuery } from '../scripts/lib/areas-capture.mjs';
import { pinAirportAnswer, serialisePinned } from '../scripts/lib/airports.mjs';
import { definitionStreetNames, parseDistrictDefinition, parseOverpassStreets, reducedStreetElements, streetQuery } from '../scripts/lib/districts.mjs';
import { parseNeighborhoodsGeoJson, parseOverpassBridges, parseTigerLines } from '../scripts/lib/geojson.mjs';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { parseTigerStreets } from '../scripts/lib/lines.mjs';
import { parseSuperiorNeighborhoods, parseTigerAreas } from '../scripts/lib/areas.mjs';
import { codeHashes, type FinishFunction } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportRequest, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { HOSTS } from '../scripts/lib/update/hosts.mjs';
import { MAP_BOX, loadRegistry, parseRegistry, sourceByKey, type Source } from '../scripts/lib/update/index.mjs';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';

// The vector sources on the updater (issue #58, items migrate-light-sources and migrate-heavy-sources): the lines (TIGERweb roads and rail, OpenStreetMap bridges),
// the City of Duluth neighborhoods, the areas (Superior neighborhoods, census places, district streets, aerodrome) and the airports. No network: the transport
// reads a recording of the service's real response shape, the sleeper is fake. Each source is run through the engine and compared, byte for byte, with what the
// capture script's own parse and reduction functions wrote from the same answers.

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (text: string) => createHash('sha256').update(enc(text)).digest('hex');

type Answer = { status: number; json?: unknown; text?: string };
type Recording = { note: string; answers: Record<string, Answer> };
const loadRecording = (name: string) => JSON.parse(readFileSync(join(repo, 'test/fixtures/update/recordings', `${name}.json`), 'utf8')) as Recording;
/** The text the transport sends for an answer: its `text` as recorded, or its `json` written compactly. */
const bodyOf = (a: Answer) => (a.json !== undefined ? JSON.stringify(a.json) : (a.text ?? ''));
const answerText = (rec: Recording, label: string) => {
  const a = rec.answers[label];
  if (a === undefined) throw new Error(`no recorded answer ${label}`);
  return bodyOf(a);
};

/** A transport that answers from a recording by request label; an unrecorded request answers 404. */
function reader(rec: Recording, log: TransportRequest[] = []): EngineTransport {
  return async (req): Promise<TransportResponse> => {
    log.push(req);
    const a = rec.answers[req.request.label];
    if (a === undefined) return { status: 404, headers: {}, body: enc('no recording') };
    return { status: a.status, headers: { 'content-type': 'application/json' }, body: enc(bodyOf(a)) };
  };
}

function newRoot() {
  const root = mkdtempSync(join(tmpdir(), 'update-vector-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  return root;
}

async function finishOf(source: Source): Promise<FinishFunction> {
  const ref = source.assembly?.finish;
  if (!ref) throw new Error(`${source.key} declares no finish function`);
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(repo, ref.path)).href)) as Record<string, FinishFunction>;
  const fn = mod[ref.name];
  if (typeof fn !== 'function') throw new Error(`${ref.path} exports no ${ref.name}`);
  return fn;
}

async function runOnce(source: Source, transport: EngineTransport, { root = newRoot(), holdChanged = false, finish }: { root?: string; holdChanged?: boolean; finish?: FinishFunction } = {}) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const runKey = 'vector';
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests: 100 });
  const outcome = await updateViaEngine({
    engine,
    source,
    io,
    runKey,
    date: '2026-11-30',
    recordSchema: null,
    finish: finish ?? (await finishOf(source)),
    holdChanged,
    code: codeHashes(source, readRepo),
    root,
  });
  const file = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null);
  const files = Object.fromEntries(source.outputs.map((o) => [o.path, file(o.path)]));
  return { outcome, root, clock, files, manifest: file(source.manifest?.path ?? '') };
}

// ---- what the capture scripts wrote from the same answers --------------------------------------------------------------------------------------------------

/** The street source of the tests asks for three streets, not the 66 of the district file: the answer of its recording names exactly those. */
const STREET_BOX = { west: -92.215, east: -92.08, south: 46.7, north: 46.845 };
const THREE_STREETS = ['Example Avenue', 'Sample Road', 'Test Street'];
function streetSource(): Source {
  const s = structuredClone(sourceByKey(real, 'district-streets-osm'));
  if (s.request.kind !== 'overpass') throw new Error('overpass');
  s.request.query = streetQuery(THREE_STREETS, STREET_BOX);
  return s;
}

function aerodromeFlipped(): Source {
  const s = structuredClone(sourceByKey(real, 'aerodrome-osm'));
  return { ...s, viaUpdater: true, manifest: { path: 'data/raw/aerodrome-osm-inputs.json', form: 'duluth-updater-inputs' } };
}

type Case = { key: string; recording: string; source: () => Source; expected: (rec: Recording) => Record<string, string>; records: number };
const lines = (rec: Recording) => LINES_TIGER_FILES.map((_, i) => answerText(rec, `document ${i + 1} of 4`));
const CASES: Case[] = [
  {
    key: 'roads-rail-tiger',
    recording: 'lines-tiger',
    source: () => sourceByKey(real, 'roads-rail-tiger'),
    // capture-lines.mjs: each TIGERweb answer parsed with the strict schema of its layer, then written as received.
    expected: (rec) => {
      const texts = lines(rec);
      LINES_TIGER_LAYERS.forEach((layer, i) => parseTigerLines(texts[i] as string, layer));
      parseTigerStreets(texts[3] as string);
      return Object.fromEntries(LINES_TIGER_FILES.map((f, i) => [f, texts[i] as string]));
    },
    records: 5,
  },
  {
    key: 'bridges-osm',
    recording: 'lines-bridges',
    source: () => sourceByKey(real, 'bridges-osm'),
    expected: (rec) => {
      const text = answerText(rec, 'overpass attempt 1');
      parseOverpassBridges(text);
      return { 'data/raw/lines-bridges-osm.json': text };
    },
    records: 2,
  },
  {
    key: 'neighborhoods-city',
    recording: 'neighborhoods-city',
    source: () => sourceByKey(real, 'neighborhoods-city'),
    expected: (rec) => {
      const text = answerText(rec, 'document 1 of 1');
      parseNeighborhoodsGeoJson(text);
      return { 'data/raw/neighborhoods.geojson': text };
    },
    records: 2,
  },
  {
    key: 'neighborhoods-superior',
    recording: 'areas-superior',
    source: () => sourceByKey(real, 'neighborhoods-superior'),
    expected: (rec) => {
      const text = answerText(rec, 'document 1 of 1');
      parseSuperiorNeighborhoods(text);
      return { 'data/raw/areas-superior-neighborhoods.geojson': text };
    },
    records: 2,
  },
  {
    key: 'places-census',
    recording: 'areas-places',
    source: () => sourceByKey(real, 'places-census'),
    expected: (rec) => {
      const texts = PLACES_CENSUS_FILES.map((_, i) => answerText(rec, `document ${i + 1} of 3`));
      for (const t of texts) parseTigerAreas(t);
      return Object.fromEntries(PLACES_CENSUS_FILES.map((f, i) => [f, texts[i] as string]));
    },
    records: 4,
  },
  {
    key: 'aerodrome-osm',
    recording: 'areas-aerodrome',
    // The entry is held (see below): the test runs it as it will be once flipped, with the manifest the flip gives it.
    source: aerodromeFlipped,
    // capture-areas.mjs: the elements of the answer without its header, written by reducedAirportText and read back.
    expected: (rec) => {
      const { elements } = parseOverpassAirport(answerText(rec, 'overpass attempt 1'));
      const text = reducedAirportText(elements);
      parseAirportFile(text);
      return { 'data/raw/areas-airport-osm.json': text };
    },
    records: 1,
  },
  {
    key: 'district-streets-osm',
    recording: 'areas-streets',
    source: streetSource,
    // capture-areas.mjs: the answer reduced to id, name, highway and geometry, sorted by id, without its header.
    expected: (rec) => ({ 'data/raw/areas-streets-osm.json': reducedStreetElements(parseOverpassStreets(answerText(rec, 'overpass attempt 1')).elements) }),
    records: 4,
  },
  {
    key: 'airports-osm',
    recording: 'airports',
    source: () => sourceByKey(real, 'airports-osm'),
    // capture-airports.mjs: only the kept tags, ways sorted by id, a way with no kept tag dropped, written by serialisePinned.
    expected: (rec) => ({ 'data/raw/airports-osm.json': serialisePinned(pinAirportAnswer(answerText(rec, 'overpass attempt 1'))) }),
    records: 2,
  },
];

describe('the seven flipped vector sources are registered as migrated, each with an updater manifest of its own', () => {
  it('declares viaUpdater, a manifest data/raw/<key>-inputs.json of the updater form and a finish function that exists', async () => {
    const wrong: string[] = [];
    for (const c of CASES.filter((x) => x.key !== 'aerodrome-osm')) {
      const s = sourceByKey(real, c.key);
      if (!s.viaUpdater) wrong.push(`${c.key}: viaUpdater`);
      if (s.manifest?.form !== 'duluth-updater-inputs' || s.manifest.path !== `data/raw/${c.key}-inputs.json`) wrong.push(`${c.key}: manifest ${s.manifest?.path}`);
      await finishOf(s).catch((err: unknown) => wrong.push(`${c.key}: ${String(err)}`));
    }
    expect(wrong).toEqual([]);
  });

  it('keeps the aerodrome held: its assembly and finish function are ready, but the entry stays on the old areas manifest and the pinned file is the earlier capture', async () => {
    const s = sourceByKey(real, 'aerodrome-osm');
    expect([s.viaUpdater, s.manifest?.path, s.manifest?.form]).toEqual([false, 'data/raw/areas-inputs.json', 'duluth-areas-inputs']);
    await expect(finishOf(s)).resolves.toBeTypeOf('function');
    // The committed file is the one the old manifest pinned (the capture through the updater moved three nodes of the outline and was not kept).
    const old = parseInputsManifest(readRepo('data/raw/areas-inputs.json') ?? '', 'areas-inputs.json', 'duluth-areas-inputs').files.find((f) => f.file === 'data/raw/areas-airport-osm.json');
    expect(sha(readRepo('data/raw/areas-airport-osm.json') ?? '')).toBe(old?.sha256);
    expect(readRepo('data/raw/aerodrome-osm-inputs.json')).toBe(null);
  });

  it('keeps ways-osm on its capture: two real runs stopped on an Overpass 502, so it has the finish function ready and viaUpdater false', async () => {
    const s = sourceByKey(real, 'ways-osm');
    expect([s.viaUpdater, s.manifest?.path, s.fetchedWith]).toEqual([false, 'data/raw/ways-inputs.json', null]);
    expect(sourceByKey(real, 'streams-osm').fetchedWith).toBe('ways-osm');
    await expect(finishOf(s)).resolves.toBeTypeOf('function');
  });

  it('keeps the terms and credit each old manifest recorded, because the bakes copy them into their headers', () => {
    const terms = Object.fromEntries(CASES.map((c) => [c.key, [sourceByKey(real, c.key).terms, sourceByKey(real, c.key).credit]]));
    expect(terms).toEqual({
      'roads-rail-tiger': ['public domain', 'US Census Bureau TIGER/Line'],
      'bridges-osm': ['ODbL', 'OpenStreetMap contributors'],
      'neighborhoods-city': ['CC BY-NC-ND', 'City of Duluth Planning Division'],
      'neighborhoods-superior': ['none published', 'City of Superior and Douglas County, Wisconsin GIS'],
      'places-census': ['public domain', 'US Census Bureau TIGERweb'],
      'aerodrome-osm': ['ODbL', 'OpenStreetMap contributors'],
      'district-streets-osm': ['ODbL', 'OpenStreetMap contributors'],
      'airports-osm': ['ODbL', 'OpenStreetMap contributors'],
    });
  });
});

describe('the engine path writes the same bytes as the capture scripts from the same recorded answers', () => {
  it('pins every output of the eight sources byte for byte, twice, and counts the records the capture counted', async () => {
    const results: Record<string, unknown> = {};
    for (const c of CASES) {
      const rec = loadRecording(c.recording);
      const a = await runOnce(c.source(), reader(rec));
      const b = await runOnce(c.source(), reader(rec));
      const expected = c.expected(rec);
      results[c.key] = {
        outcome: a.outcome.outcome,
        error: a.outcome.error,
        sameAsScript: JSON.stringify(a.files) === JSON.stringify(expected),
        sameTwice: JSON.stringify(a.files) === JSON.stringify(b.files) && a.manifest === b.manifest,
        records: a.outcome.records,
      };
    }
    const good = (records: number) => ({ outcome: 'pinned', error: null, sameAsScript: true, sameTwice: true, records });
    expect(results).toEqual(Object.fromEntries(CASES.map((c) => [c.key, good(c.records)])));
  });

  it('writes a manifest that parses, names its source, the date argument, the first output as `file` and the other outputs as `alsoPinned` with their own hashes', async () => {
    const wrong: string[] = [];
    for (const c of CASES) {
      const source = c.source();
      const rec = loadRecording(c.recording);
      const run = await runOnce(source, reader(rec));
      const m = parseInputsManifest(run.manifest ?? '', 'manifest', 'duluth-updater-inputs');
      const expected = c.expected(rec);
      const paths = source.outputs.map((o) => o.path);
      if (m.source !== c.key || m.capturedOn !== '2026-11-30' || m.file !== paths[0]) wrong.push(`${c.key}: header`);
      if (m.sha256 !== sha(expected[paths[0] as string] as string)) wrong.push(`${c.key}: sha256`);
      const also = (m.alsoPinned ?? []).map((f) => [f.file, f.sha256]);
      if (JSON.stringify(also) !== JSON.stringify(paths.slice(1).map((p) => [p, sha(expected[p] as string)]))) wrong.push(`${c.key}: alsoPinned`);
      if (paths.length === 1 && 'alsoPinned' in m) wrong.push(`${c.key}: alsoPinned on a single output`);
      if (m.credit !== source.credit || m.code.schema !== sha(readRepo(source.assembly?.schema?.path ?? '') ?? '')) wrong.push(`${c.key}: credit or code hash`);
    }
    expect(wrong).toEqual([]);
  });

  it('records no timestamp: neither the answer header nor a time of ours reaches a reduced file or a manifest', async () => {
    for (const key of ['airports-osm', 'aerodrome-osm', 'district-streets-osm']) {
      const c = CASES.find((x) => x.key === key) as Case;
      const run = await runOnce(c.source(), reader(loadRecording(c.recording)));
      expect(`${Object.values(run.files).join('')}${run.manifest}`).not.toMatch(/timestamp|osm3s|2026-11-30T/);
    }
  });

  it('keeps the Overpass header in the pinned bridges, as the capture did: the file is the answer as received', async () => {
    const run = await runOnce(sourceByKey(real, 'bridges-osm'), reader(loadRecording('lines-bridges')));
    expect(run.files['data/raw/lines-bridges-osm.json']).toContain('"timestamp_osm_base": "2026-11-29T01:59:11Z"');
  });

  it('reduces the aerodrome, the airports and the district streets to what the bakes read', async () => {
    const aero = JSON.parse((await runOnce(sourceByKey(real, 'aerodrome-osm'), reader(loadRecording('areas-aerodrome')))).files['data/raw/areas-airport-osm.json'] ?? '') as {
      elements: { tags: Record<string, string> }[];
      osm3s?: unknown;
    };
    expect(Object.keys(aero)).toEqual(['elements']);
    const airports = (await runOnce(sourceByKey(real, 'airports-osm'), reader(loadRecording('airports')))).files['data/raw/airports-osm.json'] ?? '';
    // Ways sorted by id (40 before 900), only the kept tags (no source, note or addr:street), and the way with no kept tag dropped.
    expect(airports.split('\n').map((l) => /"id":(\d+)/.exec(l)?.[1] ?? '')).toEqual(['', '40', '900', '', '']);
    expect(airports).not.toMatch(/synthetic|not kept|addr:street/);
    const streets = JSON.parse((await runOnce(streetSource(), reader(loadRecording('areas-streets')))).files['data/raw/areas-streets-osm.json'] ?? '') as {
      elements: { id: number; tags: Record<string, string> }[];
    };
    expect(streets.elements.map((e) => e.id)).toEqual([3001, 3002, 3003, 3004]);
    expect(streets.elements.every((e) => JSON.stringify(Object.keys(e.tags)) === '["name","highway"]')).toBe(true);
  });
});

describe('the TIGERweb host is paced one second apart, and each request goes out once', () => {
  it('declares at least a second between requests, and the engine waits it between the four lines requests and the three places requests', async () => {
    const interval = HOSTS['tigerweb']?.minIntervalMs ?? 0;
    expect(interval).toBeGreaterThanOrEqual(1000);
    for (const [key, recording, n] of [
      ['roads-rail-tiger', 'lines-tiger', 4],
      ['places-census', 'areas-places', 3],
    ] as const) {
      const log: TransportRequest[] = [];
      const run = await runOnce(sourceByKey(real, key), reader(loadRecording(recording), log));
      expect(log.length).toBe(n);
      expect(run.clock.waits.filter((w) => w.why === 'interval tigerweb').map((w) => w.ms)).toEqual(Array(n - 1).fill(interval));
      expect(run.outcome.fetch.requests).toBe(n);
    }
  });

  it('asks the Overpass sources once, on the first server, with the query of the registry, and sends no editor field', async () => {
    for (const key of ['bridges-osm', 'airports-osm', 'aerodrome-osm']) {
      const c = CASES.find((x) => x.key === key) as Case;
      const log: TransportRequest[] = [];
      await runOnce(c.source(), reader(loadRecording(c.recording), log));
      expect(log.length).toBe(1);
      expect(log[0]?.url).toBe('https://overpass-api.de/api/interpreter');
      expect(decodeURIComponent(log[0]?.body ?? '')).toBe(`data=${(c.source().request as { query: string }).query}`);
    }
  });
});

describe('a changed answer stops the source, naming it, and pins nothing', () => {
  const edit = async (c: Case, change: (r: Recording) => void) => {
    const rec = loadRecording(c.recording);
    change(rec);
    return runOnce(c.source(), reader(rec));
  };
  const caseOf = (key: string) => CASES.find((x) => x.key === key) as Case;
  const features = (r: Recording, label: string) => (r.answers[label]?.json as { features: { properties: Record<string, unknown> }[] }).features;
  const nothing = (run: Awaited<ReturnType<typeof runOnce>>) => [Object.values(run.files).every((f) => f === null), run.manifest];

  it('an attribute nobody asked for (an editor field) fails the neighborhoods, the Superior neighborhoods and a TIGERweb layer', async () => {
    const hoods = await edit(caseOf('neighborhoods-city'), (r) => {
      features(r, 'document 1 of 1')[0]!.properties.last_edited_user = 'someone';
    });
    expect(hoods.outcome.outcome).toBe('invalid');
    expect(hoods.outcome.error).toMatch(/^neighborhoods-city: batch 0 \(document 1 of 1\): field \(answers\): [\s\S]*Unrecognized key: "last_edited_user"/);
    expect(nothing(hoods)).toEqual([true, null]);
    const superior = await edit(caseOf('neighborhoods-superior'), (r) => {
      features(r, 'document 1 of 1')[1]!.properties.created_user = 'someone';
    });
    expect(superior.outcome.error).toMatch(/^neighborhoods-superior: batch 0 \(document 1 of 1\): field \(answers\): [\s\S]*Unrecognized key: "created_user"/);
    const tiger = await edit(caseOf('roads-rail-tiger'), (r) => {
      features(r, 'document 2 of 4')[0]!.properties.EDITOR = 'someone';
    });
    expect(tiger.outcome.outcome).toBe('invalid');
    expect(tiger.outcome.error).toMatch(/^roads-rail-tiger: batch 3 \(document 4 of 4\): field \(answers\): [\s\S]*Unrecognized key: "EDITOR"/);
    expect(nothing(tiger)).toEqual([true, null]);
  });

  it('a renamed field fails the census places', async () => {
    const run = await edit(caseOf('places-census'), (r) => {
      const p = features(r, 'document 3 of 3')[0]!.properties;
      p.GEO_ID = p.GEOID;
      delete p.GEOID;
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^places-census: batch 2 \(document 3 of 3\): field \(answers\): [\s\S]*Unrecognized key: "GEO_ID"/);
    expect(run.outcome.error).toMatch(/a TIGER area needs a GEOID/);
    expect(nothing(run)).toEqual([true, null]);
  });

  it('a request the service does not answer stops the engine at that batch, and a refusal pins none of the four lines files', async () => {
    const run = await edit(caseOf('roads-rail-tiger'), (r) => {
      delete r.answers['document 3 of 4'];
    });
    expect(run.outcome.outcome).toBe('stopped');
    expect(run.outcome.error).toMatch(/^roads-rail-tiger: batch 2 \(document 3 of 4\): the host answered 404/);
    expect(nothing(run)).toEqual([true, null]);
  });

  it('an Overpass remark (a partial answer) is refused by the bridges, the airports and the aerodrome', async () => {
    for (const key of ['airports-osm', 'aerodrome-osm']) {
      const run = await edit(caseOf(key), (r) => {
        (r.answers['overpass attempt 1']?.json as Record<string, unknown>).remark = 'runtime error: Query timed out';
      });
      expect(run.outcome.outcome).toBe('invalid');
      expect(run.outcome.error).toMatch(new RegExp(`^${key}: batch 0 \\(overpass attempt 1\\): field elements: the answer is partial`));
      expect(nothing(run)).toEqual([true, null]);
    }
    const bridges = await edit(caseOf('bridges-osm'), (r) => {
      const a = r.answers['overpass attempt 1'] as Answer;
      a.text = (a.text ?? '').replace('"elements": [', '"remark": "runtime error: Query timed out",\n  "elements": [');
    });
    expect(bridges.outcome.error).toMatch(/^bridges-osm: batch 0 \(overpass attempt 1\): field elements: the answer is partial/);
  });

  it('a street name the query asked for that has no way in the answer stops the district streets, as the capture did', async () => {
    const run = await edit(caseOf('district-streets-osm'), (r) => {
      const body = r.answers['overpass attempt 1']?.json as { elements: { tags: { name: string } }[] };
      body.elements = body.elements.filter((e) => e.tags.name !== 'Test Street');
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^district-streets-osm: batch 0 \(overpass attempt 1\): field \(answers\): the street answer has no way named "Test Street"/);
    expect(nothing(run)).toEqual([true, null]);
  });

  it('an aerodrome answer with a second way, and an airports answer with no way, are refused', async () => {
    const two = await edit(caseOf('aerodrome-osm'), (r) => {
      const body = r.answers['overpass attempt 1']?.json as { elements: unknown[] };
      body.elements = [...body.elements, body.elements[0]];
    });
    expect(two.outcome.outcome).toBe('invalid');
    expect(two.outcome.error).toMatch(/expected exactly one aerodrome way/);
    const none = await edit(caseOf('airports-osm'), (r) => {
      (r.answers['overpass attempt 1']?.json as { elements: unknown[] }).elements = [];
    });
    expect(none.outcome.outcome).toBe('invalid');
  });
});

describe('a source with several outputs is pinned whole or not at all', () => {
  const rec = loadRecording('lines-tiger');
  const seed = (text: string) => {
    const root = newRoot();
    mkdirSync(join(root, 'data/raw'), { recursive: true });
    for (const f of LINES_TIGER_FILES) writeFileSync(join(root, f), text);
    return root;
  };
  const source = sourceByKey(real, 'roads-rail-tiger');

  it('holds the whole capture when any one of the four files would change, names the files that differ, and keeps the old files and the staging folder', async () => {
    const expected = CASES[0]!.expected(rec);
    const root = seed('old bytes\n');
    // The pinned primary roads are what the answer gives; the other three differ.
    writeFileSync(join(root, LINES_TIGER_FILES[0]), expected[LINES_TIGER_FILES[0]] as string);
    const run = await runOnce(source, reader(rec), { root, holdChanged: true });
    expect(run.outcome.outcome).toBe('refused');
    expect(run.outcome.error).toMatch(/^roads-rail-tiger: the new capture differs from the pinned files \(/);
    const named = (run.outcome.error ?? '').match(/data\/raw\/[a-z-]+\.geojson/g);
    expect(named).toEqual([...LINES_TIGER_FILES.slice(1)]);
    expect(Object.values(run.files)).toEqual([expected[LINES_TIGER_FILES[0]], 'old bytes\n', 'old bytes\n', 'old bytes\n']);
    expect(run.manifest).toBe(null);
    expect(existsSync(join(root, 'data/cache/.staging/vector/roads-rail-tiger/0000.body'))).toBe(true);
  });

  it('pins all four files and the manifest when it is not held, and counts the capture unchanged when every file is what is pinned', async () => {
    const free = await runOnce(source, reader(rec), { root: seed('old bytes\n'), holdChanged: false });
    expect([free.outcome.outcome, JSON.stringify(Object.values(free.files)) === JSON.stringify(Object.values(CASES[0]!.expected(rec)))]).toEqual(['pinned', true]);
    const expected = CASES[0]!.expected(rec);
    const root = newRoot();
    mkdirSync(join(root, 'data/raw'), { recursive: true });
    for (const f of LINES_TIGER_FILES) writeFileSync(join(root, f), expected[f] as string);
    const same = await runOnce(source, reader(rec), { root, holdChanged: true });
    expect(same.outcome.outcome).toBe('unchanged');
    expect(same.manifest).not.toBe(null);
  });

  it('refuses a finish function that returns the wrong files, naming the source, the batch and the outputs it needs', async () => {
    const bad: FinishFunction = (answers) => ({ text: answers[0] ?? '', records: 1, files: [{ path: 'data/raw/somewhere-else.geojson', text: 'x' }] });
    const run = await runOnce(source, reader(rec), { finish: bad });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(
      /^roads-rail-tiger: batch 3 \(document 4 of 4\): field \(answers\): .*must return files for exactly the further outputs data\/raw\/lines-roads-secondary\.geojson/,
    );
    expect(Object.values(run.files).every((f) => f === null)).toBe(true);
  });

  it('the registry allows several outputs only with a finish function', () => {
    const entry = structuredClone(sourceByKey(real, 'airports-osm'));
    const withTwo = { ...entry, outputs: [...entry.outputs, { path: 'data/raw/airports-extra.json', store: 'committed' as const }] };
    expect(() => parseRegistry({ hosts: real.hosts, sources: [withTwo, ...real.sources.filter((s) => s.key !== 'airports-osm')] })).not.toThrow();
    const noFinish = { ...withTwo, assembly: { ...withTwo.assembly, finish: null } };
    expect(() => parseRegistry({ hosts: real.hosts, sources: [noFinish, ...real.sources.filter((s) => s.key !== 'airports-osm')] })).toThrow(
      /airports-osm: a source the updater fetches needs .*several outputs only with a finish function/,
    );
  });
});

describe('the street names of a query are read back exactly', () => {
  it('give the names of the real district definition back, and refuse a pattern that does not read back', () => {
    const definition = parseDistrictDefinition(readRepo('data/authored/areas-v3.json') ?? '');
    const names = definitionStreetNames(definition);
    expect(names.length).toBeGreaterThan(50);
    expect(streetNamesOfQuery(streetQuery(names, STREET_BOX))).toEqual(names);
    const tricky = ["St. Mary's (Old) Road", 'A\\B', 'Quote"Street', 'Plus+Star*', '[Bracket] $Money ^Hat', 'Plain Street'];
    expect(streetNamesOfQuery(streetQuery(tricky, STREET_BOX))).toEqual([...tricky].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(() => streetNamesOfQuery('[out:json];way["highway"];out tags geom;')).toThrow(/no name pattern/);
  });

  it('is the query of the registry: 66 names, and no North 17th Avenue West, the street the older pinned capture also asked for', () => {
    const s = sourceByKey(real, 'district-streets-osm');
    if (s.request.kind !== 'overpass') throw new Error('overpass');
    const names = streetNamesOfQuery(s.request.query);
    expect(names.length).toBe(66);
    expect(names).not.toContain('North 17th Avenue West');
  });
});

describe('the capture scripts are thin wrappers over the updater', () => {
  const scripts: [string, string[]][] = [
    ['scripts/capture-lines.mjs', ['roads-rail-tiger', 'bridges-osm']],
    ['scripts/capture-neighborhoods.mjs', ['neighborhoods-city']],
    ['scripts/capture-areas.mjs', ['places-census', 'neighborhoods-superior', 'district-streets-osm']],
    ['scripts/capture-airports.mjs', ['airports-osm']],
  ];

  it('are the only code that fetches these sources: no paging loop, no retry loop, no fetch, no attempt counter, no sleep of their own', () => {
    const offenders: string[] = [];
    for (const [script] of scripts) {
      const code = (readRepo(script) ?? '')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//'))
        .join('\n');
      for (const re of [/\bfetchBytes\b/, /\bsleep\b/, /OVERPASS_ATTEMPTS/, /for \(let attempt/, /resultOffset/, /\bfetch\(/, /writeFileSync/])
        if (re.test(code)) offenders.push(`${script}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });

  it('name their own source keys, which exist in the registry and are fetched by the updater, and take --only <source keys> in their usage line', () => {
    const wrong: string[] = [];
    for (const [script, keys] of scripts) {
      const text = readRepo(script) ?? '';
      if (!text.includes('--only <source keys>')) wrong.push(`${script}: usage`);
      for (const k of keys) {
        if (!text.includes(`'${k}'`)) wrong.push(`${script}: ${k}`);
        const s = sourceByKey(real, k);
        if (!s.viaUpdater || s.capture !== script) wrong.push(`${script}: ${k} registry`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('the pins the bakes read for the migrated sources', () => {
  const readText = (rel: string) => readRepo(rel);

  it('are the updater manifests of the sources, of the files that are on disk, byte for byte', () => {
    const wrong: string[] = [];
    for (const c of CASES.filter((x) => x.key !== 'aerodrome-osm')) {
      const pin = readSourcePin(c.key, { readText });
      for (const f of pin.files) {
        const text = readRepo(f.file);
        if (text === null || sha(text) !== f.sha256 || enc(text).length !== f.bytes) wrong.push(`${c.key}: ${f.file}`);
      }
      if (
        pin.files.map((f) => f.file).join() !==
        sourceByKey(real, c.key)
          .outputs.map((o) => o.path)
          .join()
      )
        wrong.push(`${c.key}: files`);
    }
    expect(wrong).toEqual([]);
  });

  it('carry the licence and credit the bakes copied into their headers, and the address of the first request', () => {
    const hoods = readSourcePin('neighborhoods-city', { readText });
    expect([hoods.licence, hoods.credit]).toEqual(['CC BY-NC-ND', 'City of Duluth Planning Division']);
    expect(hoods.url).toBe('https://services.arcgis.com/DgKyOSWnVuXUe0Jp/arcgis/rest/services/Neighborhoods_Duluth/FeatureServer/0/query?where=1%3D1&outFields=NAME,ID&outSR=4326&f=geojson');
    expect(readSourcePin('roads-rail-tiger', { readText }).files.length).toBe(4);
    expect(readSourcePin('places-census', { readText }).files.length).toBe(3);
  });

  it('give each file of a several-outputs source the address of its own request, and an Overpass source the query it sends', () => {
    const layers = (key: string) => readSourcePin(key, { readText }).files.map((f) => /MapServer\/(\d+)\//.exec(f.url ?? '')?.[1]);
    expect(layers('roads-rail-tiger')).toEqual(['2', '6', '9', '8']);
    expect(layers('places-census')).toEqual(['4', '5', '1']);
    expect(readSourcePin('bridges-osm', { readText }).query).toBe(BRIDGES_QUERY);
    expect(readSourcePin('airports-osm', { readText }).query).toBe(AIRPORTS_QUERY);
    expect(readSourcePin('neighborhoods-city', { readText }).query).toBe(null);
  });

  it('are asked for the one map box every box-shaped capture uses, whichever lib holds the request', () => {
    expect([LINES_BOX, AIRPORTS_BOX, AREAS_BOX].map((b) => JSON.stringify(b))).toEqual(Array(3).fill(JSON.stringify(MAP_BOX)));
  });
});
