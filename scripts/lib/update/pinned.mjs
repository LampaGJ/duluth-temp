// @pocTriage: not a throwaway. The reader's side of a migrated source (issue #58, item migrate-light-sources): the bakes and the asset tests read the pin of
// a source the updater fetches through ONE function, so no reader names a manifest path, a manifest form or a licence of its own. The pin is the source's
// `duluth-updater-inputs` manifest (parsed with its strict schema, scripts/lib/inputs-manifest.mjs) plus what the registry declares and the manifest does not
// repeat: the licence (the registry's `terms`) and the address of the first request (what the old per-capture manifests recorded as `url`).
// Pure but for the injected `readText(path)`, which returns a repository file's text or null.
import { parseInputsManifest } from '../inputs-manifest.mjs';
import { nextStep } from './plan.mjs';
import { loadRegistry, sourceByKey } from './registry.mjs';

/**
 * The pin of the source `key`: `{ file, bytes, sha256, capturedOn, credit, licence, url, records, source }`. `file` is the pinned file's path, `bytes` and
 * `sha256` are what the manifest recorded for it (a reader still checks the file on disk against them), `url` is the first request's address.
 * Throws, naming the source and the path, for a source the updater does not pin, a manifest that is missing, malformed or another source's.
 */
export function readSourcePin(key, { readText, registry = loadRegistry() }) {
  const source = sourceByKey(registry, key);
  if (!source.viaUpdater || source.manifest === null) throw new Error(`${key} is not a source the updater pins (its registry entry has viaUpdater false)`);
  const path = source.manifest.path;
  const text = readText(path);
  if (text === null) throw new Error(`${key}: its manifest ${path} is missing. Run \`node scripts/update.mjs --date YYYY-MM-DD --only ${key} --force --no-bake\`.`);
  const manifest = parseInputsManifest(text, path, 'duluth-updater-inputs');
  if (manifest.source !== key)
    throw new Error(`${path} is the ${manifest.source} manifest, and this reader asked for ${key}: the ${manifest.source} manifest was found where the ${key} manifest belongs`);
  if (manifest.file !== source.outputs[0].path) throw new Error(`${path} pins ${manifest.file}, and the registry says ${key} writes ${source.outputs[0].path}`);
  // A source with several outputs pins the further ones in the manifest's `alsoPinned`, in the registry's order; the manifest and the registry must agree.
  const files = [{ file: manifest.file, bytes: manifest.bytes, sha256: manifest.sha256 }, ...(manifest.alsoPinned ?? [])];
  if (JSON.stringify(files.map((f) => f.file)) !== JSON.stringify(source.outputs.map((o) => o.path)))
    throw new Error(`${path} pins ${files.map((f) => f.file).join(', ')}, and the registry says ${key} writes ${source.outputs.map((o) => o.path).join(', ')}`);
  const first = nextStep(source, []);
  const url = first.type === 'request' ? first.request.url : null;
  // Each file's own address: the request that produced it when a document source asks one address per output (the lines, the census places), else the first request's.
  // `query`: the text an Overpass source sends (the old manifests recorded it, and the bakes copy it into their headers), else null.
  const per = source.request.kind === 'document' && source.request.requests.length === source.outputs.length ? source.request.requests.map((r) => r.url) : null;
  const query = source.request.kind === 'overpass' ? source.request.query : null;
  return {
    source: key,
    file: manifest.file,
    bytes: manifest.bytes,
    sha256: manifest.sha256,
    files: files.map((f, i) => ({ ...f, url: per === null ? url : (per[i] ?? null), query })),
    capturedOn: manifest.capturedOn,
    credit: manifest.credit,
    licence: source.terms,
    url,
    query,
    records: manifest.records,
  };
}
