// @manipulation update-assemble
//   in:     the staged batches of one source of one run (data/cache/.staging/<run key>/<source key>/, read and hash-checked by readStaged in ./engine.mjs),
//           the source's registry declaration (its plan, completeness rule and `assembly` rule), its strict record schema, the capture date passed in
//           and the sha256 of the planner, the schema file and this file
//   out:    the bytes of the source's pinned file and the text of its `duluth-updater-inputs` manifest (scripts/lib/inputs-manifest.mjs); `pinAtomically`
//           moves both into place only after every check passed
//   effect: reduces (the records are checked against the plan and the strict schema, reduced to the declared fields and sorted by code unit; a record
//           that fails stops the whole source, and nothing is written)
// @pocTriage: not a throwaway. The assembly of the data updater (issue #58, item assemble-and-pin). `assemble` is pure: the same staged batches give
// the same bytes on every machine (no clock, no random source, no locale-dependent sort). Every failure names the source, the batch and the field.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { serialiseInputsManifest } from '../inputs-manifest.mjs';
import { pngSize, storeListing, tileLabel, tilePath, tilesFor } from '../terrain-tiles.mjs';
import { answeringRequests, completeness, keptRecords, nextStep } from './plan.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** A failure of assembly, naming the source, the batch (index and label) and the field. */
export class AssemblyError extends Error {
  constructor(source, batch, field, detail) {
    super(`${source}: batch ${batch === null ? '-' : `${batch.index} (${batch.label})`}: field ${field}: ${detail}`);
    this.name = 'AssemblyError';
    this.source = source;
    this.batch = batch === null ? null : batch.index;
    this.field = field;
  }
}

/** The hash of a source's request declaration: what the run key and the manifest call the plan's hash. */
export const planHash = (source) => sha256(JSON.stringify(source.request));

/** The run key of an invocation: the date and a hash of the selected source keys (in registry order) and their plan hashes. Same invocation, same key. */
export function runKeyFor(date, sources) {
  const digest = sha256(JSON.stringify({ date, sources: sources.map((s) => [s.key, planHash(s)]) }));
  return `${date}-${digest.slice(0, 12)}`;
}

/** The code hashes the manifest records, read through `readText(path)` (the caller does the I/O). */
export function codeHashes(source, readText) {
  const hashOf = (path) => {
    const text = readText(path);
    if (text === null) throw new Error(`${source.key}: the code file ${path} is missing`);
    return sha256(text);
  };
  return {
    planner: hashOf('scripts/lib/update/plan.mjs'),
    schema: source.assembly?.schema ? hashOf(source.assembly.schema.path) : null,
    assembler: hashOf('scripts/lib/update/assemble.mjs'),
  };
}

/** Code-unit order for text, numeric order for numbers, null last. */
function compareValues(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = typeof a === 'string' ? a : JSON.stringify(a);
  const y = typeof b === 'string' ? b : JSON.stringify(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

const byKeys = (keys) => (a, b) => {
  for (const k of keys) {
    const c = compareValues(a?.[k], b?.[k]);
    if (c !== 0) return c;
  }
  return 0;
};

const describeIssues = (issues) =>
  issues
    .map((i) =>
      i.code === 'unrecognized_keys'
        ? `${i.keys.map((k) => [...i.path, k].join('.')).join(', ')} (an attribute nobody asked for)`
        : `${i.path.length === 0 ? '(the record)' : i.path.join('.')} (${i.message})`,
    )
    .join('; ');

/** Which field a failed completeness rule is about. */
function completenessField(source) {
  const r = source.request;
  if (r.kind === 'counted-paged') return r.mode === 'portal' ? 'TotalFound' : r.idField;
  if (r.kind === 'keyword-fanout') return 'TotalFound';
  if (r.kind === 'overpass') return 'elements';
  if (r.kind === 'chained') return 'matters';
  return 'status';
}

const parseJson = (source, batch) => {
  try {
    return JSON.parse(decoder.decode(batch.body));
  } catch {
    throw new AssemblyError(source.key, batch, '(body)', 'the staged answer is not JSON');
  }
};

/** The paged query a batch belongs to, from its label (`<query>` or `<query> page N`). */
function queryOf(source, batch) {
  const names = source.request.kind === 'paged' ? source.request.queries.map((q) => q.name) : [];
  const hit = names.filter((n) => batch.label === n || batch.label.startsWith(`${n} page `)).sort((a, b) => b.length - a.length)[0];
  return hit ?? batch.label;
}

/** Every raw record with where it came from: `{ batch, n, group, raw, value }`. */
function rawRecords(source, batches) {
  const a = source.assembly;
  const out = [];
  const add = (batch, group, list, field) => {
    if (!Array.isArray(list)) throw new AssemblyError(source.key, batch, field, 'is not a list');
    list.forEach((raw, n) => out.push({ batch, n: n + 1, group, raw, value: raw?.attributes ?? raw?.properties ?? raw }));
  };
  switch (a.records) {
    case 'features':
      for (const b of batches) {
        if (source.request.kind === 'counted-paged' && b.index === 0) continue;
        add(b, source.request.kind === 'paged' ? queryOf(source, b) : b.label, parseJson(source, b).features, 'features');
      }
      break;
    case 'portal':
      for (const b of batches) if (b.index > 0) add(b, null, parseJson(source, b)?.Result?.EntityResults, 'Result.EntityResults');
      break;
    case 'overpass-elements':
      add(batches[0], null, parseJson(source, batches[0]).elements, 'elements');
      break;
    case 'json-array': {
      const last = batches[batches.length - 1];
      add(last, null, parseJson(source, last), '(body)');
      break;
    }
    case 'tiles':
      for (const b of batches) out.push({ batch: b, n: 1, group: null, raw: null, value: { label: b.label, bytes: b.bytes, sha256: b.sha256 } });
      break;
  }
  return out;
}

/**
 * Assemble one source from its staged batches (as `readStaged` returns them, in order). Pure. Returns
 * `{ pinned: Uint8Array, manifest, manifestText, records }`, or throws an AssemblyError naming the source, the batch and the field.
 * `recordSchema` is the strict Zod schema of one raw record, or an object of schemas by paged query name; null only for tiles.
 */
export function assemble(source, batches, { date, recordSchema, code, context = {}, finish = null }) {
  const a = source.assembly;
  if (a === null) throw new AssemblyError(source.key, null, 'assembly', 'the registry declares no assembly rule');
  if (source.manifest === null || source.outputs.length < 1 || (source.outputs.length > 1 && !a.finish))
    throw new AssemblyError(source.key, null, 'outputs', 'a pinned source has a manifest and one output (several only with a finish function)');
  if (batches.length === 0) throw new AssemblyError(source.key, null, '(batches)', 'nothing was staged');

  // 1. The staged batches are exactly the plan's requests, in order.
  const responses = [];
  for (const b of batches) {
    const step = nextStep(source, responses, { context });
    // An Overpass source that rotates its servers is answered by the planned request or by the same query to another of its servers (`answeringRequests`).
    const answered = step.type === 'request' ? answeringRequests(source, step.request).find((r) => r.id === b.id) : undefined;
    if (step.type !== 'request' || answered === undefined)
      throw new AssemblyError(
        source.key,
        b,
        'request',
        step.type === 'request' ? `the staged answer is not the request the plan asks here (${step.request.label})` : `the plan had ended (${step.type})`,
      );
    responses.push({ request: answered, status: b.status, text: b.binary ? '' : decoder.decode(b.body) });
  }
  const last = batches[batches.length - 1];
  const done = completeness(source, responses, { context });
  if (!done.complete) throw new AssemblyError(source.key, last, completenessField(source), done.reason);
  if (a.shape === 'store') return assembleStore(source, batches, { date, code });
  if (a.finish) return finished(source, batches, responses, { date, code, finish });

  // 2. Every raw record fits the strict schema.
  const raw = rawRecords(source, batches);
  if (a.records !== 'tiles') {
    if (recordSchema === null || recordSchema === undefined) throw new AssemblyError(source.key, null, 'schema', 'no record schema was given');
    for (const r of raw) {
      const schema = typeof recordSchema.safeParse === 'function' ? recordSchema : recordSchema[r.group];
      if (!schema) throw new AssemblyError(source.key, r.batch, 'schema', `no record schema for ${r.group}`);
      const parsed = schema.safeParse(r.raw);
      if (!parsed.success)
        throw new AssemblyError(source.key, { index: r.batch.index, label: `${r.batch.label}, record ${r.n}` }, describeIssues(parsed.error.issues), 'does not fit the strict schema');
    }
  }

  // 3. The kept records (the portal: de-duplicated and kept after reading), reduced to the declared fields.
  const values = a.records === 'portal' ? keptRecords(source, responses).map((value) => ({ value, group: null, batch: null })) : raw.map((r) => ({ value: r.value, group: r.group, batch: r.batch }));
  const reduce = ({ value, batch }) => {
    if (a.fields === null) return value;
    const out = {};
    for (const f of a.fields) {
      if (value === null || typeof value !== 'object' || !(f in value)) throw new AssemblyError(source.key, batch, f, 'a kept field is missing');
      out[f] = value[f];
    }
    return out;
  };
  const sort = byKeys(a.sortBy);

  // 4. Fixed formatting.
  let text;
  let count = values.length;
  if (a.shape === 'groups') {
    const order = source.request.kind === 'paged' ? source.request.queries.map((q) => q.name) : [...new Set(values.map((v) => v.group))];
    const grouped = Object.fromEntries(
      order.map((g) => [
        g,
        values
          .filter((v) => v.group === g)
          .map(reduce)
          .sort(sort),
      ]),
    );
    text = `${JSON.stringify(grouped, null, 2)}\n`;
  } else {
    const records = values.map(reduce).sort(sort);
    count = records.length;
    text = a.shape === 'ndjson' ? records.map((r) => `${JSON.stringify(r)}\n`).join('') : `${JSON.stringify(records, null, 2)}\n`;
  }
  return pinText(source, batches, text, count, { date, code });
}

/**
 * The pinned bytes and the manifest of a source, from the text its rules produced. `extra` (a source with several outputs): the texts of the further
 * outputs, `[{ path, text }]` in the registry's order; they are listed in the manifest as `alsoPinned` and returned as `extraFiles` to be pinned with it.
 */
function pinText(source, batches, text, count, { date, code, extra = [] }) {
  const pinned = encoder.encode(text);
  const extraFiles = extra.map((f) => ({ path: f.path, bytes: encoder.encode(f.text) }));
  const manifest = {
    format: 'duluth-updater-inputs',
    version: 1,
    source: source.key,
    planSha256: planHash(source),
    requestsSha256: sha256(batches.map((b) => b.id).join('\n')),
    // A source that rotates its servers says which one answered each batch; every other source has no such line.
    ...(source.request.kind === 'overpass' && source.request.rotate === true ? { answeredBy: batches.map((b) => answeringRequests(source, null).find((r) => r.id === b.id)?.url ?? null) } : {}),
    capturedOn: date,
    file: source.outputs[0].path,
    batches: batches.length,
    records: count,
    bytes: pinned.length,
    sha256: sha256(pinned),
    ...(extraFiles.length > 0 ? { alsoPinned: extraFiles.map((f) => ({ file: f.path, bytes: f.bytes.length, sha256: sha256(f.bytes) })) } : {}),
    code,
    credit: source.credit,
  };
  // A pinned file that holds its own capture date (the station inventory: `capturedOn` inside the file, in the file's own formatting) is its own manifest:
  // the manifest path is the output path, and no separate manifest is written (`manifestText` is null).
  const manifestText = source.manifest.path === source.outputs[0].path ? null : serialiseInputsManifest(manifest, `${source.key} manifest`);
  return { pinned, manifest, manifestText, records: count, ...(extraFiles.length > 0 ? { extraFiles } : {}) };
}

/**
 * A source with a `finish` function (see `Assembly` in ./schema.mjs): the function gets the answers' texts in plan order and returns the pinned text and
 * its record count. A function that is missing, throws or returns no text is a failure naming the source and the last batch; nothing is written.
 */
function finished(source, batches, responses, { date, code, finish }) {
  const last = batches[batches.length - 1];
  const ref = source.assembly.finish;
  if (typeof finish !== 'function') throw new AssemblyError(source.key, last, '(answers)', `the declared finish function ${ref.name} of ${ref.path} was not supplied`);
  let out;
  try {
    out = finish(
      responses.map((r) => r.text),
      // `bodies`: the staged bytes of each answer, in the same order, for an answer whose text is empty because it is binary (the council's workbook).
      { source, date, bodies: batches.map((b) => b.body) },
    );
  } catch (err) {
    throw new AssemblyError(source.key, last, '(answers)', err instanceof Error ? err.message : String(err));
  }
  if (out === null || typeof out !== 'object' || typeof out.text !== 'string' || out.text === '' || !Number.isInteger(out.records) || out.records < 0)
    throw new AssemblyError(source.key, last, '(answers)', `${ref.name} did not return { text, records }: a non-empty text and a record count`);
  // The further outputs of a source with several: exactly the registry's, in its order, each a non-empty text.
  const wanted = source.outputs.slice(1).map((o) => o.path);
  const given = out.files === undefined ? [] : out.files;
  if (!Array.isArray(given) || given.length !== wanted.length || !given.every((f, i) => f !== null && typeof f === 'object' && f.path === wanted[i] && typeof f.text === 'string' && f.text !== ''))
    throw new AssemblyError(
      source.key,
      last,
      '(answers)',
      `${ref.name} must return files for exactly the further outputs ${wanted.length === 0 ? '(none)' : wanted.join(', ')}, each with a non-empty text`,
    );
  // `notes` (optional): one-line facts the run report prints beside the source (a count of what the function dropped); never part of the pinned bytes or the manifest.
  if (out.notes !== undefined && (!Array.isArray(out.notes) || !out.notes.every((n) => typeof n === 'string' && n !== '' && !n.includes('\n'))))
    throw new AssemblyError(source.key, last, '(answers)', `${ref.name} returned notes that are not a list of one-line texts`);
  const pinned = pinText(source, batches, out.text, out.records, { date, code, extra: given });
  return out.notes !== undefined && out.notes.length > 0 ? { ...pinned, notes: out.notes } : pinned;
}

/**
 * A `store` source (see `Assembly` in ./schema.mjs): every staged tile body is checked for what it claims to be (a PNG of the tile size), then becomes
 * one file of the store and one line of the manifest. Returns `files` (the tile files to pin with the manifest) besides the usual fields; `pinned` is
 * the canonical listing of the store, whose sha256 the manifest records.
 */
function assembleStore(source, batches, { date, code }) {
  const r = source.request;
  if (r.kind !== 'tiles' || source.assembly.records !== 'tiles') throw new AssemblyError(source.key, null, 'assembly', 'a store is assembled from the answers of a tiles source');
  const planned = r.crops.flatMap((crop) => tilesFor(crop, r.tileSize));
  const store = source.outputs[0].path;
  const seen = new Set();
  const tiles = batches.map((b, i) => {
    const t = planned[i];
    if (t === undefined) throw new AssemblyError(source.key, b, 'tile', 'the plan has no tile for this answer');
    if (seen.has(tileLabel(t))) throw new AssemblyError(source.key, b, 'tile', `the plan asks for tile ${tileLabel(t)} twice`);
    seen.add(tileLabel(t));
    const size = pngSize(b.body);
    if (size === null) throw new AssemblyError(source.key, b, 'png', `the answer is not a PNG (${b.body.length} bytes)`);
    if (size.width !== r.tileSize || size.height !== r.tileSize) throw new AssemblyError(source.key, b, 'png', `the PNG is ${size.width} by ${size.height}, a tile is ${r.tileSize} by ${r.tileSize}`);
    return { z: t.z, x: t.x, y: t.y, bytes: b.body.length, sha256: sha256(b.body), body: b.body };
  });
  tiles.sort((a, b) => a.z - b.z || a.x - b.x || a.y - b.y);
  const listing = encoder.encode(storeListing(tiles));
  const manifest = {
    format: 'duluth-tile-store-inputs',
    version: 1,
    source: source.key,
    planSha256: planHash(source),
    requestsSha256: sha256(batches.map((b) => b.id).join('\n')),
    capturedOn: date,
    store,
    urlTemplate: r.urlTemplate,
    tileSize: r.tileSize,
    tiles: tiles.map(({ z, x, y, bytes, sha256: hash }) => ({ z, x, y, bytes, sha256: hash })),
    bytes: tiles.reduce((n, t) => n + t.bytes, 0),
    sha256: sha256(listing),
    code,
    credit: source.credit,
  };
  const manifestText = serialiseInputsManifest(manifest, `${source.key} manifest`);
  return { pinned: listing, files: tiles.map((t) => ({ path: tilePath(t, store), bytes: t.body })), manifest, manifestText, records: tiles.length };
}

/**
 * Move a set of files into place together under `root`: each is written to `<path>.update-tmp` first; only when all are written is each previous file
 * set aside and the new one renamed in. If a rename fails, the files already moved are put back, so the set is replaced whole or not at all.
 */
export function pinAtomically(root, files) {
  const at = (p) => join(root, p);
  for (const f of files) {
    mkdirSync(dirname(at(f.path)), { recursive: true });
    writeFileSync(`${at(f.path)}.update-tmp`, f.bytes);
  }
  const moved = [];
  try {
    for (const f of files) {
      const had = existsSync(at(f.path));
      if (had) renameSync(at(f.path), `${at(f.path)}.update-prev`);
      const entry = { f, had, placed: false };
      moved.push(entry);
      renameSync(`${at(f.path)}.update-tmp`, at(f.path));
      entry.placed = true;
    }
  } catch (err) {
    for (const { f, had, placed } of moved.reverse()) {
      if (placed && existsSync(at(f.path))) rmSync(at(f.path));
      if (had && existsSync(`${at(f.path)}.update-prev`)) renameSync(`${at(f.path)}.update-prev`, at(f.path));
    }
    for (const f of files) if (existsSync(`${at(f.path)}.update-tmp`)) rmSync(`${at(f.path)}.update-tmp`);
    throw err;
  }
  for (const { f, had } of moved) if (had) rmSync(`${at(f.path)}.update-prev`);
}
