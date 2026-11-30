// @pocTriage: not a throwaway. The public surface of the data updater's core (issue #58, first half: source-registry, request-plan, freshness-policy,
// dependency-graph). Everything here is PURE: no network, no clock, no file write. The fetch engine, the assembly and the `update` command (the second
// half) build on these interfaces; import from this file, not from the parts.
//
// REGISTRY (./registry.mjs, ./registry-live.mjs, ./hosts.mjs, ./schema.mjs)
//   loadRegistry() -> Registry                     every source of docs/datasets.md and the hosts table, parsed with RegistrySchema (cached per process)
//   sourceByKey(registry, key) -> Source           throws on an unknown key
//   RegistrySchema, SourceSchema, HostSchema        the strict Zod 4 shapes; parseRegistry(value) parses and throws with every problem
//   SOURCE_KINDS, KIND_NOTES, CADENCE_CLASSES, INTERVAL_DAYS, MAP_BOX
//   A source names its hosts; a request goes to the host whose baseUrl is the request's origin (hostOf in ./plan.mjs).
//
// REQUEST PLAN (./plan.mjs)
//   A request is { id, source, method, url, headers, body, label }; `id` is requestId(): sha256 of method, URL, the headers that matter and the body.
//   A response the engine hands back is { request, status, text } (`text` the body as text; '' for a binary body).
//   isStaticKind(kind) -> boolean
//   planStatic(source, { date, context }) -> Request[]      document, tiles, engine-query, browser-live, overpass, derived, authored
//   nextStep(source, responses, { context }) -> { type: 'request', request } | { type: 'done' } | { type: 'stop', reason }
//                                                     every kind; a static kind walks its planStatic list
//   completeness(source, responses) -> { complete, reason, records? }   the source's completeness rule over the collected answers
//   keptRecords(source, responses) -> records         de-duplicated, filtered after reading (the portal ignores type filters)
//   overpassRequest(source, attempt) -> Request        the server rotation of a retry
//   requestId(request) -> string; hostOf(registry, url) -> host name | null; tilesFor(crop, tileSize) -> [{ z, x, y }]
//   `context`: { inventory } for the per-station live feeds; nothing else today.
//
// FRESHNESS (./due.mjs)
//   decideFreshness(registry, disk, date, { instant, force, forceBakes, graph }) -> Decision[]  one per source, registry order
//     disk: { capturedOn: { [manifestPath]: 'YYYY-MM-DD' | null }, present: { [outputPath]: boolean } }
//     Decision: { key, state: 'fresh' | 'due' | 'manual' | 'live' | 'derived' | 'authored' | 'shared', reason, capturedOn, ageDays, freshUntil, note }
//   diskFacts(registry, { readText, exists }) -> disk   the facts above, from two injected functions (the caller does the I/O)
//   decideAge({ capturedOn, present, today, maxAgeDays, force, label }) -> { action, reason, ageDays, expiresOn }   the rule cache-policy.mjs calls
//   dayMs, dayText, cacheAgeDays, expiresOn, isCacheExpired          the UTC day arithmetic
//
// DEPENDENCY GRAPH (./graph.mjs)
//   buildGraph(registry, bakeSources) -> Graph        bakeSources: { [scripts/build-*.mjs]: source text }; reads the @manipulation headers
//   readBakeSources(rootDir) -> bakeSources           the one helper that reads files (every scripts/build-*.mjs)
//   bakesFor(graph, changedKeys) -> { bakes: string[] (topological), documents: string[] }
//   pathsReadByBake(sourceText) -> string[]            the data/ and public/ paths a bake's code names
import { HOSTS } from './hosts.mjs';

export { HOSTS };
export { CADENCE_CLASSES, HostSchema, KIND_NOTES, RegistrySchema, SOURCE_KINDS, SourceSchema, parseRegistry } from './schema.mjs';
export { INTERVAL_DAYS, MAP_BOX, PARCEL_ID_QUERY_KEYS, loadRegistry, rawQuery, registryValue, sourceByKey } from './registry.mjs';
export { LIVE_SOURCES } from './registry-live.mjs';
export { completeness, hostOf, isStaticKind, keptRecords, nextStep, overpassRequest, planStatic, queryUrl, requestId, tilesFor } from './plan.mjs';
export { cacheAgeDays, checkAge, dayMs, dayText, decideAge, decideFreshness, diskFacts, expiresOn, isCacheExpired } from './due.mjs';
export { GENERATORS, bakesFor, buildGraph, pathsReadByBake, readBakeSources, topologicalOrder } from './graph.mjs';
