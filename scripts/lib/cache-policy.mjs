// The cache policy of the property layer (issue #55), declared once. The county lot records (owners, mailing addresses, values) and the city rental
// licence roster are public records that are not stored in this repository: they are a cached copy, built by `npm run refresh:property` (locally or by the
// deploy workflow), fetched from the source, kept for a number of days, then fetched again. `scripts/refresh-property.mjs` applies this policy; the bake writes
// it into the sidecar so the page can say it.
//
// Pure: dates are `YYYY-MM-DD` strings, the arithmetic is in UTC (no daylight-saving day is ever 23 or 25 hours long here), and nothing reads the
// clock, the disk or the network. "Today" is always an argument.

/**
 * How many days a cached copy of the public property records is kept before it is fetched again from its source.
 *
 * A courtesy interval: fresh enough that the records are still right, slow enough that this project does not lean on the publishers' servers.
 * Change it here and nowhere else; the refresh command, the sidecar and the page all read this value.
 */
export const PROPERTY_CACHE_MAX_AGE_DAYS = 7;

/**
 * The captured sources, in the order a refresh reads them (`scripts/refresh-property.mjs` runs the `script` of each source the plan says to fetch, with
 * `--date` and `--update`, then the bake). `manifest` and `format` name the data/raw manifest that pins the source's cache file; `label` is the name the
 * plain lines print. One list, so the refresh command and its tests cannot disagree about which sources exist.
 */
export const REFRESH_SOURCES = [
  { key: 'parcels', label: 'lot records', manifest: 'data/raw/parcels-inputs.json', format: 'duluth-parcels-inputs', script: 'scripts/capture-parcels.mjs' },
  { key: 'roster', label: 'rental licences', manifest: 'data/raw/rental-licences-inputs.json', format: 'duluth-rental-licences-inputs', script: 'scripts/capture-rental-licences.mjs' },
  { key: 'inspections', label: 'inspections', manifest: 'data/raw/inspections-inputs.json', format: 'duluth-inspections-inputs', script: 'scripts/capture-inspections.mjs' },
  { key: 'permits', label: 'demolition permits', manifest: 'data/raw/demolition-permits-inputs.json', format: 'duluth-demolition-permits-inputs', script: 'scripts/capture-demolition-permits.mjs' },
  { key: 'tax', label: 'tax records', manifest: 'data/raw/tax-forfeit-inputs.json', format: 'duluth-tax-forfeit-inputs', script: 'scripts/capture-tax-forfeit.mjs' },
  { key: 'liquor', label: 'liquor licences', manifest: 'data/raw/liquor-licences-inputs.json', format: 'duluth-liquor-licences-inputs', script: 'scripts/capture-liquor-licences.mjs' },
  { key: 'places', label: 'named places', manifest: 'data/raw/places-inputs.json', format: 'duluth-places-inputs', script: 'scripts/capture-places.mjs' },
];

const DAY_MS = 86_400_000;

/** Milliseconds at UTC midnight of a `YYYY-MM-DD` day. Throws on text that is not a real calendar day (2026-02-30, 30/11/2026, ''). */
function dayMs(day) {
  const m = typeof day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  const fail = () => {
    throw new Error(`a date is a real day written YYYY-MM-DD, got ${JSON.stringify(day)}`);
  };
  if (m === null) return fail();
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return fail();
  return ms;
}

const dayText = (ms) => new Date(ms).toISOString().slice(0, 10);

function checkAge(maxAgeDays) {
  if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0) throw new Error(`the cache interval is a whole number of days, zero or more, got ${JSON.stringify(maxAgeDays)}`);
}

/** Whole days from the capture date to `today`: 0 on the capture day, negative when `today` is before it. */
export function cacheAgeDays(capturedOn, today) {
  return Math.round((dayMs(today) - dayMs(capturedOn)) / DAY_MS);
}

/** The last day a cache captured on `capturedOn` counts as fresh: the capture date plus the interval. */
export function expiresOn(capturedOn, maxAgeDays) {
  checkAge(maxAgeDays);
  return dayText(dayMs(capturedOn) + maxAgeDays * DAY_MS);
}

/** True from the day after `expiresOn` on: a cache is still fresh on its expiry day. */
export function isCacheExpired(capturedOn, today, maxAgeDays) {
  checkAge(maxAgeDays);
  return cacheAgeDays(capturedOn, today) > maxAgeDays;
}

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
    if (s.capturedOn === null || !s.cacheFilePresent) {
      return { key: s.key, label: s.label, capturedOn: s.capturedOn, ageDays: null, expiresOn: null, action: 'fetch', reason: 'missing' };
    }
    const ageDays = cacheAgeDays(s.capturedOn, today);
    if (ageDays < 0) throw new Error(`${s.label}: the run date ${today} is before the capture date ${s.capturedOn}; pass the real date of today`);
    const expiry = expiresOn(s.capturedOn, maxAgeDays);
    const reason = force ? 'forced' : isCacheExpired(s.capturedOn, today, maxAgeDays) ? 'expired' : 'fresh';
    return { key: s.key, label: s.label, capturedOn: s.capturedOn, ageDays, expiresOn: expiry, action: reason === 'fresh' ? 'keep' : 'fetch', reason };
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
