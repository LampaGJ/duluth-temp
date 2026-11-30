// The cache policy of the property layer (issue #55), declared once. The county lot records (owners, mailing addresses, values) and the city rental
// licence roster are public records that are not stored in this repository: they are a cached copy, built by `npm run refresh:property` (locally or by the
// deploy workflow), fetched from the source, kept for a number of days, then fetched again. `scripts/refresh-property.mjs` applies this policy; the bake writes
// it into the sidecar so the page can say it.
//
// Pure: dates are `YYYY-MM-DD` strings, the arithmetic is in UTC (no daylight-saving day is ever 23 or 25 hours long here), and nothing reads the
// clock, the disk or the network. "Today" is always an argument.
//
// The day rule itself lives in scripts/lib/update/due.mjs (the data updater's freshness policy, issue #58): this file keeps its exports and calls it.
//
// How many days a cached copy of the public property records is kept before it is fetched again (PROPERTY_CACHE_MAX_AGE_DAYS, 7): declared in
// ./property-cache-age.mjs and re-exported here. That export MUST stay the first import of this file: scripts/lib/update/registry.mjs reads the value
// while it loads, and this file loads the registry (through ./property-manifests.mjs).
export { PROPERTY_CACHE_MAX_AGE_DAYS } from './property-cache-age.mjs';
import { PROPERTY_OLD_FORMS, propertySources } from './property-manifests.mjs';
import { cacheAgeDays, checkAge, decideAge, expiresOn, isCacheExpired } from './update/due.mjs';

export { cacheAgeDays, expiresOn, isCacheExpired };

/** The name the plain lines print for each property source, by its registry `refreshKey`: the one thing the registry does not declare. */
const REFRESH_LABELS = Object.freeze({
  parcels: 'lot records',
  roster: 'rental licences',
  inspections: 'inspections',
  permits: 'demolition permits',
  tax: 'tax records',
  liquor: 'liquor licences',
  places: 'named places',
});

function deriveRefreshSources() {
  return propertySources().map((s) => {
    const label = REFRESH_LABELS[s.refreshKey];
    if (label === undefined) throw new Error(`the registry source ${s.key} has refreshKey ${s.refreshKey}, which has no label in scripts/lib/cache-policy.mjs`);
    return Object.freeze({ key: s.refreshKey, label, manifest: s.manifest.path, format: PROPERTY_OLD_FORMS[s.key], script: s.capture });
  });
}

/**
 * The captured sources, in the order a refresh reads them (`scripts/refresh-property.mjs` runs the `script` of each source the plan says to fetch, with
 * `--date` and `--update`, then the bake). `manifest` and `format` name the data/raw manifest that pins the source's cache file (`format` is its OLD
 * form; scripts/lib/property-manifests.mjs reads either form); `label` is the name the plain lines print.
 *
 * Derived from the registry (the entries with a `refreshKey`, scripts/lib/update/registry.mjs), so the refresh command and the updater cannot disagree
 * about which sources exist. The derivation runs on first use, not when this file loads: registry.mjs imports PROPERTY_CACHE_MAX_AGE_DAYS from this
 * file, so reading the registry here at load time would run before one of the two files has finished loading. The value is a plain array of frozen
 * entries as soon as anything reads it.
 */
const refreshTarget = [];
let refreshDerived = false;
const ensureRefresh = () => {
  if (!refreshDerived) {
    refreshTarget.push(...deriveRefreshSources());
    Object.freeze(refreshTarget);
    refreshDerived = true;
  }
  return refreshTarget;
};
export const REFRESH_SOURCES = new Proxy(refreshTarget, {
  get: (_t, p) => Reflect.get(ensureRefresh(), p),
  has: (_t, p) => Reflect.has(ensureRefresh(), p),
  ownKeys: () => Reflect.ownKeys(ensureRefresh()),
  getOwnPropertyDescriptor: (_t, p) => Reflect.getOwnPropertyDescriptor(ensureRefresh(), p),
  getPrototypeOf: () => Reflect.getPrototypeOf(ensureRefresh()),
  isExtensible: () => Reflect.isExtensible(ensureRefresh()),
  preventExtensions: () => Reflect.preventExtensions(ensureRefresh()),
  set: () => false,
  defineProperty: () => false,
  deleteProperty: () => false,
});

/**
 * Decide what a refresh run does, from facts only (so a test can say, for given dates and file presence, which steps run, and no network is
 * needed to know). `sources` is in run order; each is `{ key, label, capturedOn, cacheFilePresent }` where `capturedOn` is the manifest's date or
 * null when there is no manifest. A source is fetched when its cache is missing, expired on `today`, or the run is forced. `baked` says whether the
 * baked files are `current` (all there, made from the caches as they are now), `stale` (made from older captures) or `missing` (a file is absent). The
 * bake runs when any source is fetched or `baked` is not current. Throws when `today` is before a capture date: the date argument is then wrong, and a negative age
 * must not read as "fresh".
 */
export function planRefresh({ today, maxAgeDays, force, sources, baked }) {
  checkAge(maxAgeDays);
  if (baked !== 'current' && baked !== 'stale' && baked !== 'missing') throw new Error(`the baked state is current, stale or missing, got ${JSON.stringify(baked)}`);
  const planned = sources.map((s) => {
    const d = decideAge({ capturedOn: s.capturedOn, present: s.cacheFilePresent, today, maxAgeDays, force, label: s.label });
    return { key: s.key, label: s.label, capturedOn: s.capturedOn, ageDays: d.ageDays, expiresOn: d.expiresOn, action: d.action, reason: d.reason };
  });
  const fetched = planned.some((s) => s.action === 'fetch');
  const bakeReason = fetched ? 'a source was refreshed' : baked === 'missing' ? 'a baked file is missing' : baked === 'stale' ? 'the baked files are older than the caches' : null;
  return { sources: planned, bake: bakeReason !== null, bakeReason };
}

/**
 * Whether the baked files were made from the caches as they are now. `filesPresent`: all three baked files exist. `bakedInputs`: the `inputs` record
 * the last bake wrote into the sidecar (file to sha256), or null when there is none. `pinned`: `{ file, sha256 }` for every cache file present, as its
 * manifest pins it. A cache the last bake did not read at its present hash makes the baked files `stale`.
 */
export function bakedState({ filesPresent, bakedInputs, pinned }) {
  if (!filesPresent) return 'missing';
  if (bakedInputs === null) return 'stale';
  return pinned.every((p) => bakedInputs[p.file] === p.sha256) ? 'current' : 'stale';
}

const dayWord = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** One plain line for a planned source, as `planRefresh` returns it. */
export function sourceLine(source) {
  if (source.reason === 'missing') return `${source.label}: no local cache: fetch from the source`;
  const head = `${source.label}: captured ${source.capturedOn}, ${dayWord(source.ageDays)} old`;
  if (source.reason === 'fresh') return `${head}, fresh until ${source.expiresOn}`;
  if (source.reason === 'forced') return `${head}, refresh forced: fetch from the source`;
  return `${head}, past its refresh date ${source.expiresOn}: fetch from the source`;
}
