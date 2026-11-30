// @pocTriage: not a throwaway. The one reader of the seven property source manifests (issue #58, stage 2): the refresh command, the freshness decision
// and the property bake read a manifest under data/raw through `readPropertyPin`, which accepts BOTH the old per-capture form (`duluth-parcels-inputs`,
// ...) and the updater's `duluth-updater-inputs` form, so a deploy cache that still holds the old form and one that holds the new form behave the same.
// Each form is parsed with its own strict schema (scripts/lib/inputs-manifest.mjs); there is no loose fallback.
// Pure: it reads no file, no clock and no network. The caller passes the manifest text.
import { parseInputsManifest } from './inputs-manifest.mjs';
import { loadRegistry } from './update/registry.mjs';

/**
 * The old manifest form of each property source, by registry key, in refresh order. Fixed: these are the forms the capture scripts wrote before the updater
 * took the sources over (its registry `manifest.form` now names `duluth-updater-inputs`). Nothing writes them any more; they stay readable only because a
 * deploy cache saved before that may still hold one.
 */
export const PROPERTY_OLD_FORMS = Object.freeze({
  'county-lots': 'duluth-parcels-inputs',
  'rental-licences-city': 'duluth-rental-licences-inputs',
  'inspections-city': 'duluth-inspections-inputs',
  'demolition-permits-city': 'duluth-demolition-permits-inputs',
  'tax-forfeit-county': 'duluth-tax-forfeit-inputs',
  'liquor-council-list': 'duluth-liquor-licences-inputs',
  'places-osm': 'duluth-places-inputs',
});

const UPDATER_FORM = 'duluth-updater-inputs';

/** The registry entries of the seven property sources (those with a `refreshKey`), in registry order, which is the refresh order. */
export function propertySources(registry = loadRegistry()) {
  return registry.sources.filter((s) => s.refreshKey !== null);
}

/** What an old-form manifest counts as its records; the tax manifest counts two kinds of lot and no single total, so it gives null. */
function oldRecords(m) {
  switch (m.format) {
    case 'duluth-parcels-inputs':
    case 'duluth-rental-licences-inputs':
    case 'duluth-inspections-inputs':
    case 'duluth-demolition-permits-inputs':
      return m.rows;
    case 'duluth-liquor-licences-inputs':
      return m.licences;
    case 'duluth-places-inputs':
      return m.places;
    default:
      return null;
  }
}

/**
 * The normalised pin of one property source manifest: `{ form, file, capturedOn, sha256, bytes, records, credit, licence, sourceText }`.
 * `sourceKey` is the registry key (`county-lots`) or the refresh key (`parcels`). `what` names the file in an error (default: the registry's manifest path).
 * `licence` is the old manifest's own, or the registry's `terms` for the updater form (which does not record one); `sourceText` is the old manifest's
 * `source` description, null for the updater form. Throws, naming the file, on text that is not JSON or fits neither form's strict schema, on a manifest
 * of another source, and on an updater manifest that pins another file than the registry declares.
 */
export function readPropertyPin(text, sourceKey, { registry = loadRegistry(), what } = {}) {
  const source = propertySources(registry).find((s) => s.key === sourceKey || s.refreshKey === sourceKey);
  if (source === undefined) throw new Error(`${sourceKey} is not a property source (the registry's seven with a refreshKey)`);
  const path = what ?? source.manifest?.path ?? `the ${source.key} manifest`;
  const oldForm = PROPERTY_OLD_FORMS[source.key];
  let format;
  try {
    format = JSON.parse(text)?.format;
  } catch {
    format = undefined; // parseInputsManifest below reports the JSON error with the path
  }
  const expected = format === UPDATER_FORM ? UPDATER_FORM : oldForm;
  let m;
  try {
    m = parseInputsManifest(text, path, expected);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${path} fits neither the ${oldForm} form nor the ${UPDATER_FORM} form of ${source.key}: ${message}`);
  }
  if (m.format === UPDATER_FORM) {
    if (m.source !== source.key) throw new Error(`${path} is the ${m.source} manifest, and this reader asked for ${source.key}`);
    const declared = source.outputs[0]?.path;
    if (m.file !== declared) throw new Error(`${path} pins ${m.file}, and the registry says ${source.key} writes ${declared}`);
    return { form: 'updater', file: m.file, capturedOn: m.capturedOn, sha256: m.sha256, bytes: m.bytes, records: m.records, credit: m.credit, licence: source.terms, sourceText: null };
  }
  return { form: 'old', file: m.file, capturedOn: m.capturedOn, sha256: m.sha256, bytes: m.bytes, records: oldRecords(m), credit: m.credit, licence: m.licence, sourceText: m.source };
}
