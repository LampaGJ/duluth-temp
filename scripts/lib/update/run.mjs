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

/**
 * Fetch, assemble, guard and pin one source. Returns
 * `{ key, outcome: 'pinned' | 'unchanged' | 'stopped' | 'invalid' | 'refused', changed, error, fetch, records, bytes, sha256, previousSha256, guard }`.
 * `unchanged`: the new bytes equal the pinned ones; the manifest is still rewritten (its capture date moves on) and no bake follows.
 */
export async function updateViaEngine({ engine, source, io, runKey, date, recordSchema, code, root, context = {} }) {
  const fetch = await engine.fetchSource(source, { context });
  const base = { key: source.key, changed: false, error: null, fetch, records: null, bytes: null, sha256: null, previousSha256: null, guard: null };
  if (fetch.status === 'stopped') return { ...base, outcome: 'stopped', error: fetch.stop.message };
  let assembled;
  try {
    assembled = assemble(source, readStaged(io, runKey, source.key), { date, recordSchema, code, context });
  } catch (err) {
    return { ...base, outcome: 'invalid', error: err instanceof Error ? err.message : String(err) };
  }
  const out = source.outputs[0].path;
  const previous = existsSync(join(root, out)) ? new Uint8Array(readFileSync(join(root, out))) : null;
  const facts = { records: assembled.records, bytes: assembled.manifest.bytes, sha256: assembled.manifest.sha256, previousSha256: previous === null ? null : sha256(previous) };
  let guard = null;
  if (source.guard !== null) {
    try {
      guard = guardCapture(source.guard, previous === null ? null : parsePinned(source, previous, 'previous'), parsePinned(source, assembled.pinned, 'new'));
    } catch (err) {
      return { ...base, ...facts, outcome: 'invalid', error: err instanceof Error ? err.message : String(err) };
    }
    if (!guard.accept) return { ...base, ...facts, guard, outcome: 'refused', error: `${source.key}: the guard refused the new capture: ${guard.reasons.join('; ')}` };
  }
  pinAtomically(root, [
    { path: out, bytes: assembled.pinned },
    { path: source.manifest.path, bytes: assembled.manifestText },
  ]);
  io.remove(`${runKey}/${source.key}`);
  const changed = facts.previousSha256 !== facts.sha256;
  return { ...base, ...facts, guard, changed, outcome: changed ? 'pinned' : 'unchanged' };
}
