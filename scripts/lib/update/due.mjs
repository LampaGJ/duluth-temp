// @pocTriage: not a throwaway. The freshness policy of the data updater (issue #58, item freshness-policy): what is due, from declared intervals and
// recorded capture dates. Pure: dates are `YYYY-MM-DD` strings, the arithmetic is in UTC, and nothing reads the clock, the disk or the network. "Today"
// (and the instant, for a sub-daily class) is always an argument. scripts/lib/cache-policy.mjs calls `decideAge` for its seven property sources, so the
// rule exists once.

import { readPropertyPin } from '../property-manifests.mjs';

const DAY_MS = 86_400_000;

/** Milliseconds at UTC midnight of a `YYYY-MM-DD` day. Throws on text that is not a real calendar day (2026-02-30, 30/11/2026, ''). */
export function dayMs(day) {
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

/** The `YYYY-MM-DD` day of a UTC millisecond value. */
export const dayText = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Throws unless the interval is a whole number of days, zero or more. */
export function checkAge(maxAgeDays) {
  if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0) throw new Error(`the cache interval is a whole number of days, zero or more, got ${JSON.stringify(maxAgeDays)}`);
}

/** Whole days from the capture date to `today`: 0 on the capture day, negative when `today` is before it. */
export function cacheAgeDays(capturedOn, today) {
  return Math.round((dayMs(today) - dayMs(capturedOn)) / DAY_MS);
}

/** The last day a copy captured on `capturedOn` counts as fresh: the capture date plus the interval. */
export function expiresOn(capturedOn, maxAgeDays) {
  checkAge(maxAgeDays);
  return dayText(dayMs(capturedOn) + maxAgeDays * DAY_MS);
}

/** True from the day after `expiresOn` on: a copy is still fresh on its expiry day. */
export function isCacheExpired(capturedOn, today, maxAgeDays) {
  checkAge(maxAgeDays);
  return cacheAgeDays(capturedOn, today) > maxAgeDays;
}

/**
 * The day rule for one source: `{ action: 'fetch' | 'keep', reason: 'missing' | 'expired' | 'forced' | 'fresh', ageDays, expiresOn }`. Missing when there
 * is no capture date or an output file is absent; forced when asked; expired the day after `expiresOn`. Throws when `today` is before the capture date:
 * the date argument is then wrong, and a negative age must not read as "fresh".
 */
export function decideAge({ capturedOn, present, today, maxAgeDays, force, label }) {
  checkAge(maxAgeDays);
  if (capturedOn === null || !present) return { action: 'fetch', reason: 'missing', ageDays: null, expiresOn: null };
  const ageDays = cacheAgeDays(capturedOn, today);
  if (ageDays < 0) throw new Error(`${label}: the run date ${today} is before the capture date ${capturedOn}; pass the real date of today`);
  const expiry = expiresOn(capturedOn, maxAgeDays);
  const reason = force ? 'forced' : isCacheExpired(capturedOn, today, maxAgeDays) ? 'expired' : 'fresh';
  return { action: reason === 'fresh' ? 'keep' : 'fetch', reason, ageDays, expiresOn: expiry };
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/;
function instantMs(instant) {
  if (typeof instant !== 'string' || !INSTANT.test(instant) || Number.isNaN(Date.parse(instant))) throw new Error(`an instant is an ISO-8601 UTC time ending in Z, got ${JSON.stringify(instant)}`);
  return Date.parse(instant);
}

/**
 * The capture date of every source and the presence of every output, read through two injected functions so this stays pure:
 * `readText(path)` returns the file's text or null, `exists(path)` says whether a file is there. A shared manifest that records a per-file `capturedOn`
 * (a capture run with `--only`) gives the source the oldest date among its own files.
 */
export function diskFacts(registry, { readText, exists }) {
  const capturedOn = {};
  const present = {};
  for (const s of registry.sources) {
    for (const o of s.outputs) present[o.path] = exists(o.path);
    if (s.manifest === null) continue;
    const text = readText(s.manifest.path);
    if (text === null) {
      capturedOn[s.key] = null;
      continue;
    }
    if (s.refreshKey !== null) {
      // A property source: its manifest is the old per-capture form or the updater form, read through the one reader of both.
      capturedOn[s.key] = readPropertyPin(text, s.key, { registry, what: s.manifest.path }).capturedOn;
      continue;
    }
    const m = JSON.parse(text);
    const own = Array.isArray(m.files) ? m.files.filter((f) => s.outputs.some((o) => o.path === f.file) && typeof f.capturedOn === 'string').map((f) => f.capturedOn) : [];
    const dates = own.length > 0 ? own : typeof m.capturedOn === 'string' ? [m.capturedOn] : [];
    capturedOn[s.key] = dates.length === 0 ? null : [...dates].sort()[0];
  }
  return { capturedOn, present };
}

const forced = (force, key) => force === true || (Array.isArray(force) && force.includes(key));

/**
 * One decision per source, in registry order:
 * `{ key, state, due, reason, capturedOn, ageDays, freshUntil, note }`.
 * - `state` `fresh` or `due` for a source with a day or minute interval; `manual` (terrain, imagery, canopy: never due unless forced); `live` (a browser
 *   feed: the page fetches it, a health pass runs only when forced); `derived` and `authored` (no request: rebuilt by a bake, or never edited);
 *   `shared` (fetched with another source: it follows that source's decision); `held` (the registry entry carries a `hold`: never due, however it is forced).
 * - `reason` when due: `missing`, `expired`, `forced` or `upstream-of-forced-bake` (a bake in `forceBakes` reads it: forcing a bake re-reads its
 *   non-manual inputs, as `refresh:property --force` does).
 * `disk` comes from `diskFacts`. `date` is `YYYY-MM-DD`; `instant` (ISO UTC) is required only for a minute interval on a non-live source.
 * Throws when `date` is before a recorded capture date.
 */
export function decideFreshness(registry, disk, date, { instant = null, force = false, forceBakes = [] } = {}) {
  dayMs(date);
  const byKey = new Map();
  const decide = (s) => {
    const base = { key: s.key, capturedOn: disk.capturedOn[s.key] ?? null, ageDays: null, freshUntil: null, note: null };
    const isForced = forced(force, s.key);
    const upstream = forceBakes.some((b) => s.bakes.includes(b));
    // A held source (its registry `hold`) is never due: not by age, not forced, not upstream of a forced bake.
    if (s.hold) return { ...base, state: 'held', due: false, reason: null, note: s.hold.reason };
    if (s.kind === 'derived') return { ...base, state: 'derived', due: false, reason: null, note: 'rebuilt by its bake when an input changes' };
    if (s.kind === 'authored') return { ...base, state: 'authored', due: false, reason: null, note: 'never edited: a change is a new version file' };
    if (s.kind === 'browser-live') return { ...base, state: 'live', due: isForced, reason: isForced ? 'forced' : null, note: 'the page reads it; a forced run is a health pass' };
    if (s.freshness.unit === 'manual') return { ...base, state: 'manual', due: isForced, reason: isForced ? 'forced' : null, note: s.note };
    const present = s.outputs.every((o) => disk.present[o.path] === true);
    if (s.freshness.unit === 'minutes') {
      const now = instantMs(instant);
      if (base.capturedOn === null || !present) return { ...base, state: 'due', due: true, reason: 'missing' };
      const until = dayMs(base.capturedOn) + s.freshness.value * 60_000;
      const due = isForced || upstream || now > until;
      return { ...base, state: due ? 'due' : 'fresh', due, reason: isForced ? 'forced' : upstream ? 'upstream-of-forced-bake' : due ? 'expired' : null, freshUntil: new Date(until).toISOString() };
    }
    const age = decideAge({ capturedOn: base.capturedOn, present, today: date, maxAgeDays: s.freshness.value, force: isForced, label: s.key });
    const reason = age.reason === 'fresh' ? (upstream ? 'upstream-of-forced-bake' : null) : age.reason;
    return { ...base, state: reason === null ? 'fresh' : 'due', due: reason !== null, reason, ageDays: age.ageDays, freshUntil: age.expiresOn };
  };
  for (const s of registry.sources) if (s.fetchedWith === null) byKey.set(s.key, decide(s));
  return registry.sources.map((s) => {
    if (s.fetchedWith === null) return byKey.get(s.key);
    const owner = byKey.get(s.fetchedWith);
    return { ...owner, key: s.key, state: 'shared', note: `fetched with ${s.fetchedWith}: ${owner.state}${owner.reason ? ` (${owner.reason})` : ''}` };
  });
}
