// @pocTriage: not a throwaway. The operator commands of the data updater (issue #58, item operator-ergonomics): the lines `--status` prints, the
// plain-words declaration `--explain <key>` prints, and the request, byte and duration estimates `--plan` prints. Pure: every fact comes in as an
// argument (the registry, the freshness decisions, the graph, and a `readText` function the caller passes for a manifest), nothing here reads a clock,
// the network or a file of its own, and nothing prints a record: only counts, sizes, dates and hashes.
import { createHash } from 'node:crypto';
import { parseCanopyInputs, parseInputsManifest } from '../inputs-manifest.mjs';
import { readPropertyPin } from '../property-manifests.mjs';
import { planHash } from './assemble.mjs';
import { dayMs, dayText } from './due.mjs';
import { bakesFor } from './graph.mjs';
import { hostOf, isStaticKind, nextStep, planStatic } from './plan.mjs';
import { CADENCE_CLASSES, KIND_NOTES } from './schema.mjs';

const DAY_MS = 86_400_000;
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A value no longer than `max` characters: a longer one keeps its first `max` and says how long it was. */
export function shorten(text, max = 160) {
  const s = String(text);
  return s.length <= max ? s : `${s.slice(0, max)}... (${s.length} characters)`;
}

/** Milliseconds in plain units: `0 s`, `2 s`, `1 min 30 s`, `1 h 2 min`. Rounds to the second. */
export function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 === 0 ? '' : ` ${s % 60} s`}`;
  const rest = Math.floor((s % 3600) / 60);
  return `${Math.floor(s / 3600)} h${rest === 0 ? '' : ` ${rest} min`}`;
}

const megabytes = (n) => (n >= 1_000_000 ? ` (${(n / 1_000_000).toFixed(1)} MB)` : n >= 10_000 ? ` (${Math.round(n / 1000)} kB)` : '');
const sizeText = (n) => `${n} bytes${megabytes(n)}`;

// ---- --status ---------------------------------------------------------------------------------------------------------------------------

/** True for a source the updater delegates to its capture script (it is not fetched by the engine, not fetched with another source, and not a live feed). */
export const isDelegated = (s) => !s.hold && !s.viaUpdater && s.fetchedWith === null && s.capture !== null && s.kind !== 'browser-live';

/** `fresh until DATE`, `due since DATE` (the first day it is due), or why a due source is due without a date: a fact of the decision alone. */
export function freshnessText(decision) {
  if (decision.state === 'held') return `held: ${decision.note}`;
  if (decision.state === 'manual') return decision.due ? 'manual (forced)' : 'manual';
  if (decision.state === 'live') return decision.due ? 'live (forced health pass)' : 'live';
  if (decision.state === 'derived') return `derived: ${decision.note}`;
  if (decision.state === 'authored') return `authored: ${decision.note}`;
  if (!decision.due) return `fresh until ${decision.freshUntil}`;
  if (decision.reason === 'missing') return 'due (no capture recorded)';
  if (decision.reason === 'expired' && decision.freshUntil !== null)
    return decision.freshUntil.includes('T') ? `due since ${decision.freshUntil}` : `due since ${dayText(dayMs(decision.freshUntil) + DAY_MS)}`;
  return `due (${decision.reason === 'upstream-of-forced-bake' ? 'forced' : decision.reason})`;
}

/** The status of one source for `--status`: its freshness, or `manual`, `live`, `held: reason`, `not migrated: reason`, `with <owner>: ...`. */
export function sourceStatus(source, decision) {
  if (decision.state === 'held') return freshnessText(decision);
  if (decision.state === 'manual' || decision.state === 'live' || decision.state === 'derived' || decision.state === 'authored') return freshnessText(decision);
  if (decision.state === 'shared') return `with ${source.fetchedWith}: ${freshnessText({ ...decision, state: decision.due ? 'due' : 'fresh' })}`;
  if (isDelegated(source)) return `not migrated: ${source.note ?? `${source.capture} still fetches it`}`;
  return freshnessText(decision);
}

/** The publisher column of `--status` is cut to this width (the whole name is in `--explain`). */
const PUBLISHER_WIDTH = 44;

/** One line per source, grouped by cadence class (the classes' order) and in registry order inside a class: `cadence  key  publisher  status`. */
export function statusLines(registry, decisions) {
  const decisionOf = new Map(decisions.map((d) => [d.key, d]));
  const rows = registry.sources
    .map((s, i) => ({ s, i, rank: CADENCE_CLASSES.indexOf(s.cadence) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ s }) => ({
      cadence: s.cadence,
      key: s.key,
      publisher: s.publisher.length <= PUBLISHER_WIDTH ? s.publisher : `${s.publisher.slice(0, PUBLISHER_WIDTH - 3)}...`,
      status: sourceStatus(s, decisionOf.get(s.key)),
    }));
  const w = (f) => Math.max(...rows.map((r) => r[f].length));
  const [wc, wk, wp] = [w('cadence'), w('key'), w('publisher')];
  return rows.map((r) => `${r.cadence.padEnd(wc)}  ${r.key.padEnd(wk)}  ${r.publisher.padEnd(wp)}  ${r.status}`);
}

// ---- --explain --------------------------------------------------------------------------------------------------------------------------

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length] ?? 0;
}

/** Up to five keys near a mistyped one: a key that contains it or is contained in it, a key that shares a word with it, or a key a few edits away. */
export function nearestKeys(keys, text) {
  const words = new Set(text.split('-').filter((w) => w.length > 1));
  const scored = [];
  for (const key of keys) {
    let score = null;
    if (key === text) score = 0;
    else if (key.includes(text) || text.includes(key)) score = 1 + Math.abs(key.length - text.length) / 100;
    else {
      const shared = key.split('-').filter((w) => words.has(w)).length;
      const d = distance(key, text);
      if (shared > 0) score = 2 - shared / 10;
      else if (d <= Math.max(2, Math.floor(text.length / 3))) score = 3 + d;
    }
    if (score !== null) scored.push({ key, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || (a.key < b.key ? -1 : 1))
    .slice(0, 5)
    .map((x) => x.key);
}

/**
 * The last capture of a source, read from its manifest text through the readers that exist (scripts/lib/inputs-manifest.mjs; the property sources through
 * scripts/lib/property-manifests.mjs, which reads both of their forms): `{ form, capturedOn, batches, records, bytes, sha256, files }`, or `null` when
 * the source has no manifest or it is not there, or `{ error }` (naming the file) when it does not fit its schema. `readText(path)` returns text or null.
 */
export function lastCapture(source, readText, registry) {
  if (source.manifest === null) return null;
  const path = source.manifest.path;
  const text = readText(path);
  if (text === null) return null;
  try {
    if (source.outputs[0]?.path === path) {
      // The pinned file is its own manifest (the station inventory): its date inside, its size and hash from the text, its records the lists it holds.
      const json = JSON.parse(text);
      const records = Object.values(json).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
      return { form: 'the pinned file itself', capturedOn: json.capturedOn ?? null, batches: null, records, bytes: Buffer.byteLength(text), sha256: sha256(text), files: [] };
    }
    if (source.refreshKey !== null) {
      const pin = readPropertyPin(text, source.key, { registry, what: path });
      return {
        form: pin.form,
        planSha256: pin.form === 'updater' ? (JSON.parse(text).planSha256 ?? null) : null,
        capturedOn: pin.capturedOn,
        batches: pin.form === 'updater' ? (JSON.parse(text).batches ?? null) : null,
        records: pin.records,
        bytes: pin.bytes,
        sha256: pin.sha256,
        files: [],
      };
    }
    const json = JSON.parse(text);
    if (json.format === undefined) {
      const m = parseCanopyInputs(text, path);
      return {
        form: 'canopy processing record',
        capturedOn: m.capturedOn,
        batches: null,
        records: null,
        bytes: null,
        sha256: null,
        files: m.grids.map((g) => ({ path: `data/raw/${g.file}`, bytes: g.bytes, sha256: g.sha256 })),
      };
    }
    const m = parseInputsManifest(text, path, json.format);
    if (m.format === 'duluth-updater-inputs')
      return {
        form: m.format,
        planSha256: m.planSha256,
        capturedOn: m.capturedOn,
        batches: m.batches,
        records: m.records,
        bytes: m.bytes + (m.alsoPinned ?? []).reduce((n, f) => n + f.bytes, 0),
        sha256: m.sha256,
        files: (m.alsoPinned ?? []).length === 0 ? [] : [{ path: m.file, bytes: m.bytes, sha256: m.sha256 }, ...m.alsoPinned.map((f) => ({ path: f.file, bytes: f.bytes, sha256: f.sha256 }))],
      };
    if (m.format === 'duluth-tile-store-inputs') return { form: m.format, capturedOn: m.capturedOn, batches: m.tiles.length, records: m.tiles.length, bytes: m.bytes, sha256: m.sha256, files: [] };
    if (Array.isArray(m.files))
      return {
        form: m.format,
        capturedOn: m.capturedOn,
        batches: null,
        records: m.files.reduce((n, f) => n + f.features, 0),
        bytes: m.files.reduce((n, f) => n + f.bytes, 0),
        sha256: null,
        files: m.files.map((f) => ({ path: f.file, bytes: f.bytes, sha256: f.sha256 })),
      };
    return { form: m.format, capturedOn: m.capturedOn, batches: null, records: null, bytes: m.bytes ?? null, sha256: m.sha256 ?? null, files: [] };
  } catch (err) {
    return { error: `${source.key}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}` };
  }
}

/** What "complete" means for a source, in words (the rule of `completeness` in ./plan.mjs). */
function completenessWords(s) {
  const r = s.request;
  if (s.fetchedWith !== null) return `none of its own: ${s.fetchedWith} makes the request and its completeness applies`;
  switch (r.kind) {
    case 'counted-paged':
      if (r.mode === 'portal') return 'the unique case ids that come back equal the total the portal reported for the search';
      if (r.mode === 'arcgis-count') return 'the features that come back equal the count the service gave first';
      return 'the features that come back match, id by id and in order, the id list the service gave first';
    case 'keyword-fanout':
      return 'every keyword returns as many records as the portal reported for it';
    case 'chained':
      return 'the renewal workbook was found and the matters list is shorter than the service limit';
    case 'paged':
      return `every query ends on its last page (${r.stopRule === 'short-page' ? 'a short or empty page' : 'a page that does not say more is coming'}), within ${r.maxPages} pages`;
    case 'overpass':
      return 'the answer carries elements and no remark (a remark means a partial answer)';
    case 'derived':
    case 'authored':
      return 'not applicable: nothing is requested';
    case 'browser-live':
      return 'not applicable: the page reads it live and a failed read shows as a status, not a gap';
    default:
      return 'every planned request is answered with status 200';
  }
}

function kindWords(s) {
  const r = s.request;
  const detail = r.kind === 'counted-paged' ? ` (${r.mode})` : r.kind === 'engine-query' ? ` (${r.engine})` : '';
  return `${s.kind}${detail}${s.kind in KIND_NOTES ? `: ${KIND_NOTES[s.kind]}` : ''}`;
}

function hostLine(name, h, source) {
  const asks = h.transientStatuses === 'any-failure' ? 'any failure' : h.transientStatuses.length === 0 ? 'nothing' : `status ${h.transientStatuses.join(', ')}`;
  const retry = h.retry.attempts === 1 ? 'a failed request is not asked again' : `a failed request (${asks}) is asked again, ${h.retry.attempts} tries in all, ${h.retry.waitMs} ms apart`;
  const spacing = h.minIntervalMs === 0 ? 'no minimum interval' : `at least ${h.minIntervalMs} ms between requests`;
  return `host: ${name} (${h.baseUrl}): ${spacing}; budget ${h.budgetPerRun} ${h.budgetUnit} a run, ${source.budget} for this source; stops at once on ${h.stopStatuses.join(', ')}; ${retry}; ${plural(h.concurrency, 'request')} at a time`;
}

/** The first request a source would send, as text, or null when it sends none. */
function firstRequestText(s, date) {
  if (s.kind === 'derived' || s.kind === 'authored') return null;
  if (s.kind === 'browser-live') return `the page asks ${shorten(s.request.urlPattern)}${s.request.everyMs === null ? ' on demand' : ` every ${s.request.everyMs} ms while open`}`;
  try {
    const req = isStaticKind(s.kind)
      ? planStatic(s, { date })[0]
      : (() => {
          const step = nextStep(s, []);
          return step.type === 'request' ? step.request : undefined;
        })();
    if (req === undefined) return null;
    const what = req.method === 'ENGINE' ? `${s.request.engine} query ${shorten(req.body ?? '', 200)}` : `${req.method} ${shorten(req.url)}${req.body ? ` with body ${shorten(req.body, 120)}` : ''}`;
    return what;
  } catch {
    return 'built per station from the inventory';
  }
}

const routeWords = (s) =>
  s.hold
    ? 'never: the source is held, no run fetches it'
    : s.viaUpdater
      ? 'through the engine'
      : s.fetchedWith !== null
        ? `no request of its own (${s.fetchedWith} carries it)`
        : isDelegated(s)
          ? `delegated to ${s.capture} (not migrated)`
          : 'no fetch (live, derived or authored)';

/**
 * A source's declaration in plain words, as lines: publisher, kind, cadence, host rules, the first request, completeness, fields kept, pins, manifest, last
 * capture, freshness, guard, change hook, bakes and the artifacts they write. `last` is `lastCapture`'s answer; `decision` the freshness decision, or
 * null when no date was given. Never a record.
 */
export function explainLines({ registry, graph, source: s, decision, last, date }) {
  const lines = [`${s.key}: ${s.title}`, `publisher: ${s.publisher}`, `kind: ${kindWords(s)}`, `runs: ${routeWords(s)}`];
  if (s.hold) lines.push(`hold: ${s.hold.reason}. Never due, \`--only\` naming it is refused and \`--force\` does not override it; lifting the hold is an edit of its registry entry.`);
  const interval = s.freshness.unit === 'manual' ? 'manual: never run by a routine refresh' : `fresh for ${plural(s.freshness.value, s.freshness.unit === 'days' ? 'day' : 'minute')}`;
  lines.push(`cadence: ${s.cadence}, ${interval}`);
  if (s.hosts.length === 0) lines.push('host: none (no request is sent)');
  for (const name of s.hosts) lines.push(hostLine(name, registry.hosts[name], s));
  const first = firstRequestText(s, date);
  lines.push(first === null ? 'first request: none' : `first request: ${first}`);
  lines.push(`completeness: ${completenessWords(s)}`);
  lines.push(`bulk route: probed ${s.bulkRoute.probedOn}, ${s.bulkRoute.decision}: ${s.bulkRoute.found}; ${s.bulkRoute.reason}`);
  const fields = s.assembly?.fields ?? s.fieldsKept;
  lines.push(`fields kept: ${fields.length === 0 ? 'none listed' : shorten(fields.join(', '), 300)}`);
  lines.push(
    s.outputs.length === 0
      ? 'pinned: nothing (rebuilt by its bake, or authored)'
      : `pinned: ${s.outputs.map((o) => `${o.path} (${o.store === 'committed' ? 'committed' : 'cache: git-ignored, fetched again when missing'})`).join(', ')}`,
  );
  lines.push(
    s.manifest === null
      ? 'manifest: none'
      : s.manifest.path === s.outputs[0]?.path
        ? `manifest: the pinned file itself (${s.manifest.path})`
        : `manifest: ${s.manifest.path}${s.manifest.form ? ` (form ${s.manifest.form})` : ''}`,
  );
  if (last === null) lines.push('last capture: none recorded');
  else if ('error' in last) lines.push(`last capture: the manifest could not be read: ${shorten(last.error, 240)}`);
  else {
    const facts = [
      last.capturedOn,
      last.records === null ? null : plural(last.records, 'record'),
      last.batches === null ? null : plural(last.batches, 'batch', 'batches'),
      last.bytes === null ? null : `${last.bytes} bytes`,
      last.sha256 === null ? null : `sha256 ${last.sha256}`,
    ];
    lines.push(`last capture: ${facts.filter((f) => f !== null).join(', ')}`);
    if (last.files.length > 0) for (const f of last.files) lines.push(`  ${f.path}: ${f.bytes} bytes, sha256 ${f.sha256}`);
    // A pin written under an earlier request plan (for example the portal's page of 500 before its page of 1,000) is still a valid pin: freshness reads the date only.
    if (typeof last.planSha256 === 'string' && last.planSha256 !== planHash(s))
      lines.push(
        'request plan: this pin was captured under an earlier request plan than the registry declares now; it stays valid and fresh until its interval ends, and the next fetch uses the current plan',
      );
  }
  lines.push(
    decision === null
      ? 'freshness: not decided (pass --date YYYY-MM-DD)'
      : `freshness: ${freshnessText(decision)}${decision.capturedOn === null ? '' : ` (captured ${decision.capturedOn}${decision.ageDays === null ? '' : `, ${plural(decision.ageDays, 'day')} old on ${date}`})`}`,
  );
  lines.push(
    s.guard === null
      ? 'guard: none'
      : `guard: refuses a capture that loses more than ${Math.round(s.guard.maxLossShare * 100)}% of its ${s.guard.noun}, empties a collection, or empties a group that had records (collections: ${s.guard.collections.map((c) => c.name).join(', ')})`,
  );
  lines.push(s.changeHook === null ? 'change hook: none' : `change hook: ${s.changeHook.name} (${s.changeHook.path}), run by ${s.changeHook.runBy}`);
  let plan = null;
  try {
    plan = s.fetchedWith === null && s.key in graph.sourceBakes ? bakesFor(graph, [s.key]) : null;
  } catch {
    plan = null;
  }
  if (plan === null || (plan.bakes.length === 0 && plan.skippedManual.length === 0)) lines.push('bakes: none read it');
  for (const b of plan?.bakes ?? []) lines.push(`bake: ${b} writes ${shorten((graph.bakes[b]?.outputs ?? []).join(', ') || 'nothing named', 300)}`);
  for (const b of plan?.skippedManual ?? []) lines.push(`bake (downloads, run by hand): ${b} writes ${shorten((graph.bakes[b]?.outputs ?? []).join(', ') || 'nothing named', 300)}`);
  if (plan !== null && plan.generators.length > 0) lines.push(`then regenerates: ${plan.generators.join(', ')}`);
  return lines;
}

// ---- --plan estimates -------------------------------------------------------------------------------------------------------------------

/**
 * The size of one source's fetch: `{ key, requests, exact, bytes, minMs, byHost, text }`. A static kind (every request known from the declaration) counts exactly;
 * a dynamic kind (paged, counted-paged, keyword-fanout, chained: the answers say how many pages) is an ESTIMATE from `last.batches`, the number of batches of the
 * last run, and with no earlier run it is at least the one request that is certain. `bytes` is the last capture's pinned size (null with none);
 * `minMs` the host's minimum interval times the request count, summed over hosts. `last` is `lastCapture`'s answer (an `{ error }` counts as none).
 */
export function estimateSource(registry, s, date, last) {
  const known = last !== null && !('error' in last) ? last : null;
  const bytes = known?.bytes ?? null;
  const byHost = {};
  const add = (host, n) => {
    if (host !== null && host !== undefined) byHost[host] = (byHost[host] ?? 0) + n;
  };
  let requests;
  let exact;
  let basis;
  if (isStaticKind(s.kind)) {
    const planned = planStatic(s, { date });
    for (const r of planned) add(r.method === 'ENGINE' ? s.hosts[0] : hostOf(registry, r.url), 1);
    requests = planned.length;
    exact = true;
    basis = plural(requests, 'request');
  } else {
    const step = nextStep(s, []);
    const firstHost = step.type === 'request' ? hostOf(registry, step.request.url) : null;
    const host = s.hosts.length === 1 ? s.hosts[0] : (firstHost ?? s.hosts[0]);
    exact = false;
    if (known !== null && known.batches !== null && known.batches > 0) {
      requests = known.batches;
      basis = `about ${plural(requests, 'request')}, from the last run`;
    } else {
      requests = 1;
      basis = 'at least 1 request (no earlier run to estimate from)';
    }
    add(host, requests);
  }
  const minMs = Object.entries(byHost).reduce((n, [h, c]) => n + c * (registry.hosts[h]?.minIntervalMs ?? 0), 0);
  const where = Object.keys(byHost).join(', ');
  const wait =
    minMs === 0
      ? `no minimum interval on ${where}`
      : `at least ${formatDuration(minMs)} (${Object.entries(byHost)
          .map(([h]) => `${registry.hosts[h]?.minIntervalMs} ms apart on ${h}`)
          .join(', ')})`;
  const size = bytes === null ? 'no earlier size to go by' : `${sizeText(bytes)} pinned last time`;
  return { key: s.key, requests, exact, bytes, minMs, byHost, text: `${basis}; ${size}; ${wait}` };
}

/**
 * The totals of a run over the sources it would fetch through the engine: per host (requests, the minimum time at its interval, the pinned bytes of the sources
 * whose first host it is) and for the run (the hosts are asked one source after another, so the minimum times add). `lastOf(source)` gives each source's last
 * capture. `lines` are the printable totals, `estimated` is true where any count in the total is an estimate.
 */
export function estimateRun(registry, sources, date, lastOf) {
  const estimates = sources.map((s) => estimateSource(registry, s, date, lastOf(s)));
  const hosts = {};
  estimates.forEach((e, i) => {
    for (const [h, n] of Object.entries(e.byHost)) {
      const t = (hosts[h] ??= { requests: 0, minMs: 0, bytes: 0, estimated: false });
      t.requests += n;
      t.minMs += n * (registry.hosts[h]?.minIntervalMs ?? 0);
      t.estimated ||= !e.exact;
    }
    const first = sources[i].hosts[0];
    if (first !== undefined && e.bytes !== null && first in hosts) hosts[first].bytes += e.bytes;
  });
  const total = {
    requests: estimates.reduce((n, e) => n + e.requests, 0),
    minMs: Object.values(hosts).reduce((n, h) => n + h.minMs, 0),
    bytes: estimates.reduce((n, e) => n + (e.bytes ?? 0), 0),
    estimated: estimates.some((e) => !e.exact),
  };
  const lines = ['per host:'];
  for (const h of Object.keys(hosts).sort()) {
    const t = hosts[h];
    const gap = registry.hosts[h]?.minIntervalMs ?? 0;
    lines.push(`  ${h}: ${plural(t.requests, 'request')}, at least ${formatDuration(t.minMs)} (${gap === 0 ? 'no minimum interval' : `${gap} ms apart`}${t.estimated ? '; count estimated' : ''})`);
  }
  lines.push(
    `run: ${plural(total.requests, 'request')}${total.estimated ? ' (some counts are estimates)' : ''}, ${total.bytes === 0 ? 'no earlier size to go by' : `${sizeText(total.bytes)} pinned last time`}, at least ${formatDuration(total.minMs)}`,
  );
  return { sources: estimates, hosts, total, lines };
}
