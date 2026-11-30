// @pocTriage: not a throwaway. The health pass over the live browser feeds (issue #58, item now-data-through-registry): `node scripts/update.mjs --date D --class now
// --instant T` runs ONE request per feed through the fetch engine, reads each answer with the page's own parser and schema, and reports per feed the status,
// the record count, the records the page's `refused` rule left out and the newest observation time. It pins nothing and reads no clock: the instant is an argument.
//
// The reading is the page's, not a copy of it: `parseNws`, `parseIem`, `parseAmbient`, `parseCoops`, `parseUsgs`, `parseModelField`, `parsePointEstimate` and
// `parseOuterField` are the functions loadSnapshot and the model loaders call (src/data/sources/*.ts, src/data/openMeteo.ts, src/data/outerModel.ts), so a feed the
// page would read as an error is an error here, with the page's sentence, and `counts.refused` is the page's own count (src/data/sources/common.ts, `gateRefusals`).
//
// A host that refused a request (HTTP 403 or 429, a bot check) is not asked again in the run: the feeds of that host after it are `skipped`, not retried.
import { HEALTH_POINT } from './live-feeds.mjs';

/** The engine stop codes after which the host is left alone for the rest of the run. */
const LEAVE_HOST = new Set(['refused', 'bot-check']);

/**
 * Run each feed's derived source through the engine, in order. Returns `{ feed, fetch, skipped }` per feed: `fetch` is the engine's result
 * (`engine.fetchSource`), `skipped` the reason a feed was not asked (its host refused an earlier request of the run).
 */
export async function runFeeds({ engine, feeds }) {
  const left = new Map();
  const results = [];
  for (const feed of feeds) {
    const host = feed.source.hosts[0];
    if (left.has(host)) {
      results.push({ feed, fetch: null, skipped: `not asked: ${host} refused an earlier request of this run (${left.get(host)})` });
      continue;
    }
    const fetch = await engine.fetchSource(feed.source, {});
    if (fetch.status === 'stopped' && LEAVE_HOST.has(fetch.stop.code)) left.set(host, fetch.stop.message);
    results.push({ feed, fetch, skipped: null });
  }
  return results;
}

const parseJson = (text, describeError) => {
  try {
    return { json: JSON.parse(text) };
  } catch (err) {
    return { error: describeError(err) };
  }
};

/** An engine answer as the page's Outcome (src/data/http.ts): a 404 is `missing`, any other accepted status carries its JSON, an unreadable body is `failed`. */
function outcomeOf(answer, describeError) {
  if (answer.status === 404) return { kind: 'missing' };
  const parsed = parseJson(answer.text, describeError);
  return parsed.error === undefined ? { kind: 'ok', json: parsed.json } : { kind: 'failed', error: parsed.error };
}

const newestOf = (times) => {
  const valid = times.filter((t) => typeof t === 'string' && !Number.isNaN(Date.parse(t)));
  return valid.length === 0 ? null : valid.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
};

/** What one SourceReport of the page says: status, records, the page's refused count, the newest reading, and the page's own error sentence. */
function fromReport(report, extra = {}) {
  const c = report.counts;
  const bits = [`${c.stationsInArea} asked`, `${c.withoutTemperature} without temperature`, `${c.unreachable} unreachable`, `${c.expired} expired`];
  return {
    status: report.status,
    records: report.readings.length,
    refused: c.refused ?? 0,
    newest: newestOf(report.readings.map((r) => r.observedAt)),
    note: [report.status === 'ok' ? bits.join(', ') : report.error, extra.note].filter(Boolean).join('; '),
  };
}

/** The answers of a feed in the order of its `asks`, each with its ask: `{ ask, status, text }`. */
const answersOf = (feed, fetch) => feed.asks.map((ask, i) => ({ ask, status: fetch.responses[i]?.status, text: fetch.responses[i]?.text ?? '' }));

/** The NWS station list answer: how many stations it lists and how many of them the page's schema refuses. */
function listNote(answer, page, describeError) {
  const parsed = parseJson(answer.text, describeError);
  if (parsed.error !== undefined) return { error: `the station list: ${parsed.error}` };
  const envelope = page.schemas.NwsStationsPageSchema.safeParse(parsed.json);
  if (!envelope.success) return { error: `the station list: ${describeError(envelope.error)}` };
  const refused = envelope.data.features.filter((f) => !page.schemas.NwsStationFeatureSchema.safeParse(f).success).length;
  return { listed: envelope.data.features.length, refused };
}

/** Read one fed feed's answers with the page's parser. Returns `{ status, records, refused, newest, note }`; throws nothing: a failure is `status: 'error'`. */
function readFeed(feed, answers, { page, inventory, now }) {
  const { describeError } = page.http;
  const first = answers[0];
  const one = (parse) => {
    const parsed = parseJson(first.text, describeError);
    if (parsed.error !== undefined) return { status: 'error', records: 0, refused: 0, newest: null, note: parsed.error };
    return parse(parsed.json);
  };
  switch (feed.key) {
    case 'weather-nws': {
      const list = listNote(answers[0], page, describeError);
      const probes = answers.slice(1).map((a) => ({ station: a.ask.station, outcome: outcomeOf(a, describeError) }));
      const report = fromReport(page.nws.parseNws(probes, now), { note: list.error ?? `the list answered ${list.listed} stations (${list.refused} refused)` });
      return { ...report, refused: report.refused + (list.refused ?? 0) };
    }
    case 'weather-iem':
      return one((json) => fromReport(page.iem.parseIem(json, inventory.iem, now)));
    case 'weather-ambient':
      return one((json) => fromReport(page.ambient.parseAmbient(json, now)));
    case 'weather-coops': {
      const probes = answers.map((a) => ({ station: a.ask.station, product: a.ask.product, outcome: outcomeOf(a, describeError) }));
      return fromReport(page.coops.parseCoops(probes, now));
    }
    case 'weather-usgs':
      return one((json) => fromReport(page.usgs.parseUsgs(json, now)));
    case 'openmeteo-grid':
    case 'openmeteo-outer':
    case 'openmeteo-point':
      return one((json) => {
        try {
          if (feed.key === 'openmeteo-point') {
            const p = page.openMeteo.parsePointEstimate(json, HEALTH_POINT.lat, HEALTH_POINT.lon);
            return { status: 'ok', records: 1, refused: 0, newest: p.validAt, note: 'one point, a model estimate' };
          }
          const field = feed.key === 'openmeteo-grid' ? page.openMeteo.parseModelField(json, now) : page.outer.parseOuterField(json, now);
          return { status: 'ok', records: field.tempC.length, refused: 0, newest: field.validAt, note: `a ${field.cols} x ${field.rows} grid, a model estimate` };
        } catch (err) {
          return { status: 'error', records: 0, refused: 0, newest: null, note: describeError(err) };
        }
      });
    default:
      throw new Error(`no reader for the feed ${feed.key}`);
  }
}

/**
 * The report of a run: one entry per feed, `{ key, status, requests, records, refused, newest, ageMin, note }`. `status`: `ok` or `error` (the page's own
 * verdict on the answer), `stopped` (the engine stopped the feed: a refusal, a bot check, a status the host does not retry, the budget), or `skipped`.
 * `instant` is the ISO time the page would have asked at; `ageMin` is how many minutes older the newest observation is than that instant.
 */
export function healthReport({ results, page, inventory, instant }) {
  const now = new Date(instant);
  return results.map(({ feed, fetch, skipped }) => {
    const base = { key: feed.key, requests: fetch?.requests ?? 0 };
    if (skipped !== null) return { ...base, status: 'skipped', records: null, refused: null, newest: null, ageMin: null, note: skipped };
    if (fetch.status === 'stopped') return { ...base, status: 'stopped', code: fetch.stop.code, records: null, refused: null, newest: null, ageMin: null, note: fetch.stop.message };
    const read = readFeed(feed, answersOf(feed, fetch), { page, inventory, now });
    const ageMin = read.newest === null ? null : Math.round((now.getTime() - Date.parse(read.newest)) / 60_000);
    return { ...base, ...read, ageMin };
  });
}

/** The lines the command prints: one per feed. */
export function healthLines(entries) {
  return entries.map((e) => {
    const head = `${e.key.padEnd(16)} ${(e.status === 'stopped' ? `stopped (${e.code})` : e.status).padEnd(18)}`;
    if (e.records === null) return `${head} ${e.note}`;
    const newest = e.newest === null ? 'no observation' : `newest ${e.newest} (${e.ageMin} min before the instant)`;
    return `${head} ${e.records} records, ${e.refused} refused, ${newest}; ${e.note} [${e.requests} requests]`;
  });
}

/** The exit code of a health pass: 4 when the page would read a feed as an error, else 3 when the engine stopped a feed or skipped one, else 0. */
export const healthExitCode = (entries) => (entries.some((e) => e.status === 'error') ? 4 : entries.some((e) => e.status === 'stopped' || e.status === 'skipped') ? 3 : 0);
