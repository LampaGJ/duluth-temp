// @manipulation update-source
//   in:     one registry source with `viaUpdater` and an `assembly` rule; the answers its plan gets through the fetch engine (./engine.mjs, staged under
//           data/cache/.staging/<run key>/<source key>/); the pinned file and manifest already on disk (for the guard and the change count)
//   out:    the source's pinned file (its single registry output) and its `duluth-updater-inputs` manifest, both moved into place together, or nothing
//   effect: reduces (./assemble.mjs: plan check, completeness, strict schema, field reduction, code-unit sort); a stopped, invalid or refused source
//           writes nothing and keeps its staging folder
// @pocTriage: not a throwaway. One source through the updater, in the order of the spec: fetch, assemble and pin, hooks. scripts/update.mjs calls it
// for every due source the registry marks as migrated; the replay tests call it against recordings. No clock: the engine's sleeper and clock are injected.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assemble, pinAtomically } from './assemble.mjs';
import { readStaged } from './engine.mjs';
import { guardCapture } from './hooks.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const decoder = new TextDecoder();

function parsePinned(source, bytes, what) {
  const text = decoder.decode(bytes);
  if (source.assembly?.shape === 'ndjson')
    return text
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l));
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${source.key}: the ${what} pinned file is not JSON, so its guard cannot read it`);
  }
}

/** The `sha256` a store source's manifest on disk records, or null when there is none or it does not say. */
function previousStoreSha256(root, source) {
  const at = join(root, source.manifest.path);
  if (!existsSync(at)) return null;
  try {
    const value = JSON.parse(readFileSync(at, 'utf8'));
    return typeof value?.sha256 === 'string' ? value.sha256 : null;
  } catch {
    return null;
  }
}

/**
 * Fetch, assemble, guard and pin one source. Returns
 * `{ key, outcome: 'pinned' | 'unchanged' | 'stopped' | 'invalid' | 'refused', changed, error, fetch, records, bytes, sha256, previousSha256, guard }`.
 * `unchanged`: the new bytes equal the pinned ones; the manifest is still rewritten (its capture date moves on) and no bake follows.
 * `finish`: the function the source's `assembly.finish` names (the caller imports it). `holdChanged`: refuse, writing nothing, bytes that differ from an
 * existing pinned file (the old capture scripts' behaviour without `--update`).
 */
export async function updateViaEngine({ engine, source, io, runKey, date, recordSchema, code, root, context = {}, finish = null, holdChanged = false }) {
  const fetch = await engine.fetchSource(source, { context });
  const base = { key: source.key, changed: false, error: null, fetch, records: null, bytes: null, sha256: null, previousSha256: null, guard: null };
  if (fetch.status === 'stopped') return { ...base, outcome: 'stopped', error: fetch.stop.message };
  let assembled;
  try {
    assembled = assemble(source, readStaged(io, runKey, source.key), { date, recordSchema, code, context, finish });
  } catch (err) {
    return { ...base, outcome: 'invalid', error: err instanceof Error ? err.message : String(err) };
  }
  const out = source.outputs[0].path;
  // A store (a folder of files, assembled with `files`) has no single pinned file: what it was before is what its manifest recorded.
  const files = assembled.files ?? null;
  const previous = files === null && existsSync(join(root, out)) ? new Uint8Array(readFileSync(join(root, out))) : null;
  const previousSha256 = files === null ? (previous === null ? null : sha256(previous)) : previousStoreSha256(root, source);
  const facts = { records: assembled.records, bytes: assembled.manifest.bytes, sha256: assembled.manifest.sha256, previousSha256, ...(assembled.notes ? { notes: assembled.notes } : {}) };
  // A source with several outputs (assembly `finish` returning `files`): `sha256` is the digest of every output's sha256 in registry order, `previousSha256`
  // the same digest of what is pinned now (null while any output is missing, a first capture), and `differing` names each output whose bytes would change.
  const extra = assembled.extraFiles ?? [];
  let differing = [];
  if (extra.length > 0) {
    const outputs = [
      { path: out, was: previous === null ? null : sha256(previous), now: assembled.manifest.sha256 },
      ...extra.map((f) => ({ path: f.path, was: existsSync(join(root, f.path)) ? sha256(readFileSync(join(root, f.path))) : null, now: sha256(f.bytes) })),
    ];
    const digest = (shas) => sha256(shas.join('\n'));
    facts.previousSha256 = outputs.every((o) => o.was !== null) ? digest(outputs.map((o) => o.was)) : null;
    facts.sha256 = digest(outputs.map((o) => o.now));
    facts.bytes = assembled.manifest.bytes + extra.reduce((n, f) => n + f.bytes.length, 0);
    differing = outputs.filter((o) => o.was !== null && o.was !== o.now);
  }
  let guard = null;
  if (source.guard !== null) {
    try {
      guard = guardCapture(source.guard, previous === null ? null : parsePinned(source, previous, 'previous'), parsePinned(source, assembled.pinned, 'new'));
    } catch (err) {
      return { ...base, ...facts, outcome: 'invalid', error: err instanceof Error ? err.message : String(err) };
    }
    if (!guard.accept) return { ...base, ...facts, guard, outcome: 'refused', error: `${source.key}: the guard refused the new capture: ${guard.reasons.join('; ')}` };
  }
  // The capture scripts' `--update` rule: bytes that differ from the pinned file are written only when asked for (`holdChanged` false).
  if (holdChanged && facts.previousSha256 !== null && facts.previousSha256 !== facts.sha256)
    return {
      ...base,
      ...facts,
      guard,
      outcome: 'refused',
      error:
        extra.length === 0
          ? `${source.key}: the new capture differs from the pinned file (pinned sha256 ${facts.previousSha256}, fetched ${facts.sha256}); nothing was written. Look at the difference, then pass --update to re-pin.`
          : `${source.key}: the new capture differs from the pinned files (${differing.map((o) => `${o.path}: pinned sha256 ${o.was}, fetched ${o.now}`).join('; ')}); nothing was written. Look at the difference, then pass --update to re-pin.`,
    };
  pinAtomically(root, [...(files ?? [{ path: out, bytes: assembled.pinned }, ...extra]), ...(assembled.manifestText === null ? [] : [{ path: source.manifest.path, bytes: assembled.manifestText }])]);
  io.remove(`${runKey}/${source.key}`);
  const changed = facts.previousSha256 !== facts.sha256;
  return { ...base, ...facts, guard, changed, outcome: changed ? 'pinned' : 'unchanged' };
}
