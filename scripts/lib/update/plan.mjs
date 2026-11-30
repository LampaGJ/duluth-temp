// @pocTriage: not a throwaway. The request planners of the data updater (issue #58, item request-plan): one pure planner per kind.
// A static kind returns its full ordered request list from the declaration (and the date); a dynamic kind is a step function from the declaration and
// the answers so far to the next request, "done" or "stop". Every planner states its completeness rule as a pure function of the collected answers.
// No network, no clock, no file access. The engine (second half) runs these plans; this file never fetches.
import { createHash } from 'node:crypto';
import { CITY_SOURCES, citySearchBody, keepRecord } from '../city-records.mjs';
import { attachmentsUrl, parseAttachments, parseMatters, pickRenewalMatter, pickWorkbook } from '../liquor-licences.mjs';
import { isRental, searchBody } from '../rental-roster.mjs';
import { tilesFor } from '../terrain-tiles.mjs';

/** Kinds whose whole plan is known before the first answer. */
const STATIC_KINDS = new Set(['document', 'tiles', 'engine-query', 'browser-live', 'overpass', 'derived', 'authored']);
export const isStaticKind = (kind) => STATIC_KINDS.has(kind);

/** Headers that change what a server answers; the User-Agent and the like are left out of a request's identity. */
const IDENTITY_HEADERS = ['content-type', 'tenantid', 'tenantname', 'tyler-tenanturl', 'tyler-tenant-culture'];
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The stable identity of a request: sha256 over method, URL, the headers that matter (lower-cased, sorted) and the body. */
export function requestId({ method, url, headers = {}, body = null }) {
  const kept = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), v])
    .filter(([k]) => IDENTITY_HEADERS.includes(k))
    .sort((a, b) => byCodePoint(a[0], b[0]));
  return createHash('sha256')
    .update(JSON.stringify([method, url, kept, body ?? '']))
    .digest('hex');
}

/** `accept`: statuses besides 200 the answer to this request may carry and still be an answer (a browser-live feed's `acceptStatuses`); not part of its identity. */
const make = (source, label, { method = 'GET', url, headers = {}, body = null, accept = [] }) => {
  const r = { source: source.key, label, method, url, headers, body };
  return { id: requestId(r), ...r, ...(accept.length > 0 ? { accept } : {}) };
};

/** True for a status the request's plan counts as an answer: 200, or one the request lists in `accept`. */
const answered = (x) => x.status === 200 || (x.request?.accept ?? []).includes(x.status);

/** The registry host name whose baseUrl is the origin of `url`, or null. */
export function hostOf(registry, url) {
  for (const [name, h] of Object.entries(registry.hosts)) if (url === h.baseUrl || url.startsWith(`${h.baseUrl}/`)) return name;
  return null;
}

const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const JSON_BODY = { 'Content-Type': 'application/json;charset=UTF-8' };

/** One query URL from a base, its pairs and the encoding (see the request schema). */
export function queryUrl(url, pairs, encoding) {
  if (pairs.length === 0) return url;
  const q = encoding === 'search-params' ? new URLSearchParams(pairs).toString() : pairs.map(([k, v]) => `${k}=${v}`).join('&');
  return `${url}?${q}`;
}

/** Insert the two paging pairs at `at` (null: the end). */
const withPaging = (pairs, at, offset, count) => {
  const paging = [
    ['resultOffset', String(offset)],
    ['resultRecordCount', String(count)],
  ];
  const i = at === null ? pairs.length : at;
  return [...pairs.slice(0, i), ...paging, ...pairs.slice(i)];
};

/** The tiles that cover a pixel crop at its zoom, ordered by x then y: the one function the plan and scripts/build-terrain.mjs both use (scripts/lib/terrain-tiles.mjs). */
export { tilesFor };

/** The request for attempt `attempt` (0 first) of an Overpass source: the servers in turn, as the line, area and airport captures rotate them. */
export function overpassRequest(source, attempt = 0) {
  const r = source.request;
  const server = r.servers[attempt % r.servers.length];
  return make(source, `overpass attempt ${attempt + 1}`, { method: 'POST', url: server, headers: FORM, body: `data=${encodeURIComponent(r.query)}` });
}

/**
 * Every request that may answer the planned request `planned` of `source`, the planned one first. An Overpass source that declares `request.rotate` may be
 * answered by any of its servers (`overpassRequest(source, 0..n-1)`: the engine asks the next one when a server's own tries are used up); every other
 * request is answered by itself alone. The engine's journal and the assembler accept a staged answer whose identity is any of these.
 */
export function answeringRequests(source, planned) {
  const r = source.request;
  if (r.kind === 'overpass' && r.rotate === true && r.servers.length > 1) return r.servers.map((_, i) => overpassRequest(source, i));
  return [planned];
}

/**
 * The full ordered request list of a static kind. `context.inventory` (the parsed src/data/inventory.json) is needed for the per-station live feeds.
 * Throws for a dynamic kind: use `nextStep`.
 */
export function planStatic(source, { date = null, context = {} } = {}) {
  void date;
  const r = source.request;
  if (source.fetchedWith !== null) return [];
  switch (r.kind) {
    case 'document':
      return r.requests.map((q, i) => make(source, `document ${i + 1} of ${r.requests.length}`, { method: q.method, url: q.url, body: q.body, headers: q.body === null ? {} : FORM }));
    case 'overpass':
      return [overpassRequest(source, 0)];
    case 'tiles':
      return r.crops.flatMap((crop) =>
        tilesFor(crop, r.tileSize).map((t) =>
          make(source, `${crop.name} tile ${t.z}/${t.x}/${t.y}`, { url: r.urlTemplate.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y)) }),
        ),
      );
    case 'engine-query':
      return [make(source, `${r.engine} query`, { method: 'ENGINE', url: `engine:${r.engine}`, body: r.text })];
    case 'browser-live': {
      const accept = r.acceptStatuses ?? [];
      if (r.perStation === null) return r.urls.map((url, i) => make(source, `feed ${i + 1}`, { url, accept }));
      const inventory = context.inventory;
      if (!inventory) throw new Error(`${source.key}: the plan needs the station inventory (context.inventory)`);
      if (r.perStation === 'nws') return inventory.nws.map((s) => make(source, `station ${s.id}`, { url: `https://api.weather.gov/stations/${encodeURIComponent(s.id)}/observations/latest`, accept }));
      const url = new URL('https://mesonet.agron.iastate.edu/api/1/currents.json');
      for (const id of new Set(inventory.iem.map((s) => s.id))) url.searchParams.append('station', id);
      return [make(source, 'every inventory station', { url: url.href, accept })];
    }
    case 'derived':
    case 'authored':
      return [];
    default:
      throw new Error(`${source.key}: kind ${r.kind} is dynamic; use nextStep`);
  }
}

const parse = (response, what) => {
  try {
    return JSON.parse(response.text);
  } catch {
    throw new Error(`${what}: the answer is not JSON (${response.text.slice(0, 80)})`);
  }
};
const statusOk = (responses) => responses.every(answered);
const request = (r) => ({ type: 'request', request: r });
const DONE = Object.freeze({ type: 'done' });
const stop = (reason) => ({ type: 'stop', reason });

// ---- paged: ArcGIS offset pages, a next link, or one request per query ----------------------------------------------------------------------

/** Walk the answers of a paged source query by query; returns where the walk stands. */
function pagedState(source, responses) {
  const r = source.request;
  let i = 0;
  const finished = [];
  for (const [qi, q] of r.queries.entries()) {
    const pages = [];
    let next = null;
    let ended = false;
    let offset = 0;
    for (;;) {
      const page = pages.length;
      const req =
        page === 0
          ? q.paging === 'offset'
            ? make(source, `${q.name} page 1`, { url: queryUrl(q.url, withPaging(q.params, q.pagingAt, 0, r.pageSize), q.encoding) })
            : make(source, `${q.name}${q.paging === 'none' ? '' : ' page 1'}`, { url: queryUrl(q.url, q.params, q.encoding) })
          : q.paging === 'offset'
            ? make(source, `${q.name} page ${page + 1}`, { url: queryUrl(q.url, withPaging(q.params, q.pagingAt, offset, r.pageSize), q.encoding) })
            : make(source, `${q.name} page ${page + 1}`, { url: next });
      const answer = responses[i];
      if (answer === undefined) return { request: req, finished };
      i++;
      if (answer.status !== 200) return { stop: `${q.name} page ${page + 1} answered ${answer.status}`, finished };
      const json = parse(answer, `${source.key} ${q.name} page ${page + 1}`);
      pages.push(json);
      if (q.paging === 'none') {
        ended = true;
      } else if (q.paging === 'next-link') {
        const features = Array.isArray(json.features) ? json.features : [];
        next = json.pagination?.next ?? null;
        ended = features.length === 0 || next === null;
      } else {
        if (!Array.isArray(json.features)) return { stop: `${q.name} page ${page + 1} has no features array`, finished };
        const n = json.features.length;
        const more = json.exceededTransferLimit === true || json.properties?.exceededTransferLimit === true;
        // Advance by what came back, not by the page size asked: a server whose limit is lower than the page size still gets every record.
        offset += n;
        ended = r.stopRule === 'short-page' ? n === 0 || (n < r.pageSize && !more) : !more || n === 0;
      }
      if (ended) break;
      if (pages.length >= r.maxPages) return { stop: `${q.name}: more than ${r.maxPages} pages; something is wrong`, finished };
    }
    finished.push({ query: q.name, index: qi, pages });
  }
  return { request: null, finished };
}

// ---- counted-paged: a count or an id list first, then the pages ---------------------------------------------------------------------------

function countedState(source, responses) {
  const r = source.request;
  if (r.mode === 'portal') return portalState(source, responses);
  const countReq = make(source, r.mode === 'arcgis-count' ? 'count' : 'id list', { url: queryUrl(r.url, r.countParams, r.encoding) });
  const first = responses[0];
  if (first === undefined) return { request: countReq };
  if (first.status !== 200) return { stop: `the ${countReq.label} answered ${first.status}` };
  const head = parse(first, `${source.key} ${countReq.label}`);
  let expected;
  let ids = null;
  if (r.mode === 'arcgis-count') {
    if (!Number.isInteger(head.count) || head.count < 0) return { stop: 'the count answer is not { count }' };
    expected = head.count;
  } else {
    if (!Array.isArray(head.objectIds) || !head.objectIds.every((x) => Number.isInteger(x) && x > 0)) return { stop: 'the id list answer is not { objectIds }' };
    ids = [...head.objectIds].sort((a, b) => a - b);
    expected = ids.length;
  }
  const pages = [];
  let offset = 0;
  for (let p = 0; ; p++) {
    let req;
    if (r.mode === 'arcgis-id-ranges') {
      const chunk = ids.slice(p * r.pageSize, (p + 1) * r.pageSize);
      if (chunk.length === 0) return { request: null, expected, ids, pages };
      const where = `${r.idField} >= ${chunk[0]} AND ${r.idField} <= ${chunk[chunk.length - 1]}`;
      req = make(source, `ids ${chunk[0]} to ${chunk[chunk.length - 1]}`, {
        url: queryUrl(
          r.url,
          r.params.map(([k, v]) => [k, k === 'where' ? where : v]),
          r.encoding,
        ),
      });
    } else {
      req = make(source, `page ${p + 1}`, { url: queryUrl(r.url, withPaging(r.params, null, offset, r.pageSize), r.encoding) });
    }
    const answer = responses[1 + p];
    if (answer === undefined) return { request: req, expected, ids, pages };
    if (answer.status !== 200) return { stop: `${req.label} answered ${answer.status}`, expected, ids, pages };
    const json = parse(answer, `${source.key} ${req.label}`);
    if (json.error) return { stop: `${req.label}: the service answered with an error: ${JSON.stringify(json.error).slice(0, 160)}`, expected, ids, pages };
    if (!Array.isArray(json.features)) return { stop: `${req.label} has no features array`, expected, ids, pages };
    pages.push(json);
    if (r.mode === 'arcgis-id-ranges') continue;
    const n = json.features.length;
    const more = json.exceededTransferLimit === true || json.properties?.exceededTransferLimit === true;
    offset += n;
    if (n === 0 || (n < r.pageSize && !more)) return { request: null, expected, ids, pages };
    if (pages.length >= r.maxPages) return { stop: `more than ${r.maxPages} pages; something is wrong`, expected, ids, pages };
  }
}

const PORTAL_BODIES = { 'rental-roster': searchBody };

/** The portal's criteria call, then numbered search pages until TotalPages; a total that changes between pages stops the source. */
function portalState(source, responses) {
  const r = source.request;
  const base = r.url;
  const criteriaReq = make(source, 'criteria', { url: `${base}${r.portal.criteriaPath}`, headers: {} });
  const first = responses[0];
  if (first === undefined) return { request: criteriaReq, pages: [] };
  if (first.status !== 200) return { stop: `the criteria request answered ${first.status}`, pages: [] };
  const criteria = parse(first, `${source.key} criteria`).Result;
  if (criteria === null || typeof criteria !== 'object') return { stop: 'the criteria answer has no Result model', pages: [] };
  const body = PORTAL_BODIES[r.portal.body];
  const pages = [];
  let totalPages = 1;
  let totalFound = null;
  for (let page = 1; ; page++) {
    const req = make(source, `page ${page}`, { method: 'POST', url: `${base}${r.portal.searchPath}`, headers: JSON_BODY, body: JSON.stringify(body(criteria, page)) });
    const answer = responses[page];
    if (answer === undefined) return { request: req, pages, totalFound };
    if (answer.status !== 200) return { stop: `page ${page} answered ${answer.status}`, pages, totalFound };
    const res = parse(answer, `${source.key} page ${page}`).Result;
    if (!res || !Array.isArray(res.EntityResults) || !Number.isInteger(res.TotalPages) || !Number.isInteger(res.TotalFound))
      return { stop: `page ${page} does not fit the portal answer`, pages, totalFound };
    if (totalFound !== null && (res.TotalFound !== totalFound || res.TotalPages !== totalPages))
      return { stop: `the total changed between pages: ${totalFound} found on ${totalPages} pages, then ${res.TotalFound} on ${res.TotalPages}`, pages, totalFound };
    totalFound = res.TotalFound;
    totalPages = res.TotalPages;
    pages.push(res);
    if (page >= res.TotalPages || res.EntityResults.length === 0) return { request: null, pages, totalFound };
    if (pages.length >= r.maxPages) return { stop: `more than ${r.maxPages} pages; something is wrong`, pages, totalFound };
  }
}

// ---- keyword fan-out: the portal's criteria, then each keyword's pages -------------------------------------------------------------------

function fanoutState(source, responses) {
  const r = source.request;
  const criteriaReq = make(source, 'criteria', { url: `${r.url}${r.criteriaPath}` });
  const first = responses[0];
  if (first === undefined) return { request: criteriaReq, keywords: [] };
  if (first.status !== 200) return { stop: `the criteria request answered ${first.status}`, keywords: [] };
  const criteria = parse(first, `${source.key} criteria`).Result;
  if (criteria === null || typeof criteria !== 'object') return { stop: 'the criteria answer has no Result model', keywords: [] };
  const done = [];
  let i = 1;
  for (const keyword of r.keywords) {
    const pages = [];
    let totalPages = 1;
    let totalFound = null;
    for (let page = 1; page <= totalPages; page++) {
      const req = make(source, `"${keyword}" page ${page}`, {
        method: 'POST',
        url: `${r.url}${r.searchPath}`,
        headers: JSON_BODY,
        body: JSON.stringify(citySearchBody(criteria, r.citySource, keyword, page)),
      });
      const answer = responses[i];
      if (answer === undefined) return { request: req, keywords: done };
      i++;
      if (answer.status !== 200) return { stop: `"${keyword}" page ${page} answered ${answer.status}`, keywords: done };
      const res = parse(answer, `${source.key} "${keyword}" page ${page}`).Result;
      if (!res || !Array.isArray(res.EntityResults) || !Number.isInteger(res.TotalPages) || !Number.isInteger(res.TotalFound))
        return { stop: `"${keyword}" page ${page} does not fit the portal answer`, keywords: done };
      if (res.TotalPages > r.maxPagesPerKeyword) return { stop: `"${keyword}" needs ${res.TotalPages} pages (more than ${r.maxPagesPerKeyword}): too broad to read politely`, keywords: done };
      if (totalFound !== null && res.TotalFound !== totalFound) return { stop: `the total of "${keyword}" changed between pages: ${totalFound}, then ${res.TotalFound}`, keywords: done };
      totalFound = res.TotalFound;
      totalPages = res.TotalPages;
      pages.push(res);
      if (res.EntityResults.length === 0) break;
    }
    done.push({ keyword, pages, totalFound });
  }
  return { request: null, keywords: done };
}

// ---- chained: the council liquor list -------------------------------------------------------------------------------------------------

function chainedState(source, responses) {
  const r = source.request;
  const first = make(source, 'the renewal search', { url: r.firstUrl });
  const at = (i) => responses[i];
  if (at(0) === undefined) return { request: first };
  if (at(0).status !== 200) return { stop: `the renewal search answered ${at(0).status}` };
  const remaining = parseMatters(at(0).text);
  let i = 1;
  let workbook = null;
  for (let tried = 0; tried < r.maxTried && workbook === null; tried++) {
    const matter = pickRenewalMatter(remaining);
    if (matter === null) break;
    remaining.splice(remaining.indexOf(matter), 1);
    const req = make(source, `the attachments of matter ${matter.id}`, { url: attachmentsUrl(matter.id) });
    if (at(i) === undefined) return { request: req };
    if (at(i).status !== 200) return { stop: `${req.label} answered ${at(i).status}` };
    workbook = pickWorkbook(parseAttachments(at(i).text));
    i++;
  }
  if (workbook === null) return { stop: 'no liquor licence renewal resolution with a workbook was found' };
  const wb = make(source, 'the workbook', { url: workbook.url });
  if (at(i) === undefined) return { request: wb };
  if (at(i).status !== 200) return { stop: `the workbook answered ${at(i).status}` };
  i++;
  const last = make(source, 'the liquor matters', { url: r.lastUrl });
  if (at(i) === undefined) return { request: last };
  if (at(i).status !== 200) return { stop: `the liquor matters answered ${at(i).status}` };
  const matters = parseMatters(at(i).text);
  return { request: null, workbook, matters: matters.length };
}

const STATE = { paged: pagedState, 'counted-paged': countedState, 'keyword-fanout': fanoutState, chained: chainedState };

/**
 * The next step of a source's plan: `{ type: 'request', request }`, `{ type: 'done' }` or `{ type: 'stop', reason }`. The same source and the same
 * answers always give the same step. A static kind walks its `planStatic` list (and stops on a non-200 answer).
 */
export function nextStep(source, responses, { context = {} } = {}) {
  if (isStaticKind(source.kind) || source.fetchedWith !== null) {
    const list = planStatic(source, { context });
    const bad = responses.find((x) => !answered(x));
    if (bad) return stop(`${bad.request?.label ?? 'a request'} answered ${bad.status}`);
    const next = list[responses.length];
    return next === undefined ? DONE : request(next);
  }
  const state = STATE[source.kind](source, responses);
  if (state.stop) return stop(state.stop);
  return state.request ? request(state.request) : DONE;
}

/** Records of a portal or fan-out source, de-duplicated by CaseId in first-seen order and filtered after reading (the server ignores type filters). */
export function keptRecords(source, responses) {
  const r = source.request;
  if (r.kind === 'counted-paged' && r.mode === 'portal') {
    const { pages } = portalState(source, responses);
    return pages.flatMap((p) => p.EntityResults).filter((rec) => (r.portal.keep === 'rental' ? isRental(rec) : true));
  }
  if (r.kind === 'keyword-fanout') {
    const { keywords } = fanoutState(source, responses);
    const byId = new Map();
    for (const k of keywords) for (const p of k.pages) for (const rec of p.EntityResults) if (!byId.has(rec.CaseId)) byId.set(rec.CaseId, rec);
    return [...byId.values()].filter((rec) => keepRecord(r.citySource, rec));
  }
  throw new Error(`${source.key}: keptRecords applies to the portal sources only`);
}

const incomplete = (reason) => ({ complete: false, reason });

/**
 * The completeness rule of the source over the collected answers, matching what today's capture checks:
 * - counted-paged, arcgis-ids or arcgis-id-ranges: the ids received, in order, equal the ids the id list gave (capture-parcels.mjs);
 * - counted-paged, arcgis-count: the features received equal the count (capture-openspace.mjs);
 * - counted-paged, portal: the unique CaseIds equal the TotalFound the portal reported (capture-rental-licences.mjs);
 * - keyword-fanout: each keyword's records equal its TotalFound (scripts/lib/city-capture.mjs);
 * - paged: every query ended on a short or final page, within its page limit;
 * - chained: a workbook was found and the matters list is under the service's limit (capture-liquor-licences.mjs);
 * - a static kind: every planned request was answered 200.
 */
export function completeness(source, responses, { context = {} } = {}) {
  const r = source.request;
  if (source.fetchedWith !== null) return { complete: true, reason: `fetched with ${source.fetchedWith}: its completeness applies` };
  const step = nextStep(source, responses, { context });
  if (step.type === 'stop') return incomplete(step.reason);
  if (step.type === 'request') return incomplete(`not finished: ${step.request.label} is still to ask`);
  if (!statusOk(responses)) return incomplete('an answer was not 200');
  switch (r.kind) {
    case 'counted-paged': {
      if (r.mode === 'portal') {
        const { pages, totalFound } = portalState(source, responses);
        const unique = new Set(pages.flatMap((p) => p.EntityResults.map((x) => x.CaseId))).size;
        return unique === totalFound
          ? { complete: true, reason: `${unique} unique CaseIds, as the portal reported` }
          : incomplete(`${unique} unique CaseIds came back, the portal reports ${totalFound} found`);
      }
      const { expected, ids, pages } = countedState(source, responses);
      const got = pages.flatMap((p) => p.features.map((f) => f.attributes?.[r.idField] ?? f.properties?.[r.idField] ?? f.id ?? null));
      if (r.mode === 'arcgis-count')
        return got.length === expected
          ? { complete: true, reason: `${got.length} features, the count the service gave` }
          : incomplete(`${got.length} features came back, the service counted ${expected}`);
      if (got.length !== ids.length) return incomplete(`${got.length} features came back, the service listed ${ids.length} ids: the data changed while it was read, or a page was cut short`);
      return got.every((id, i) => id === ids[i]) ? { complete: true, reason: `${got.length} features, id by id as listed` } : incomplete('the ids that came back are not the ones the service listed');
    }
    case 'keyword-fanout': {
      const { keywords } = fanoutState(source, responses);
      const short = keywords.find((k) => k.pages.reduce((n, p) => n + p.EntityResults.length, 0) !== k.totalFound);
      return short
        ? incomplete(`keyword "${short.keyword}" returned ${short.pages.reduce((n, p) => n + p.EntityResults.length, 0)} records, the portal reports ${short.totalFound} found`)
        : { complete: true, reason: `every keyword returned its TotalFound (${CITY_SOURCES[r.citySource].label})` };
    }
    case 'chained': {
      const state = chainedState(source, responses);
      return state.matters >= r.listLimit
        ? incomplete(`the service answered ${state.matters} matters, its limit; the list may be cut short`)
        : { complete: true, reason: `the workbook and ${state.matters} matters` };
    }
    case 'paged':
      return { complete: true, reason: 'every query ended on its last page' };
    case 'overpass': {
      const json = parse(responses[0], source.key);
      if (json.remark) return incomplete(`the answer is partial: ${String(json.remark).slice(0, 120)}`);
      return Array.isArray(json.elements) ? { complete: true, reason: `${json.elements.length} elements` } : incomplete('the answer has no elements');
    }
    default:
      return { complete: true, reason: 'every planned request was answered' };
  }
}
