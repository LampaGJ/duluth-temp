// @pocTriage: not a throwaway. The dependency graph of the data updater (issue #58, item dependency-graph): sources to bakes to artifacts.
// Derived, never hand-kept: a bake's inputs and outputs are the paths its `@manipulation` header names (read with the schema registry's own scanner,
// scripts/lib/schema-registry-scan.mjs) plus the outputs and manifests of the registry sources that list it under `bakes`; a bake that downloads inside
// itself (build-terrain, build-imagery, build-canopy) is the `capture` of a manual source and also writes that source's outputs. Bake order follows from
// one bake's outputs being another's inputs. `buildGraph` and `bakesFor` are pure; `readBakeSources` is the one helper that reads files.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ARTIFACTS as artifactGroups } from '../schema-registry-config.mjs';
import { blankComments, byCodePoint, parseManipulationHeader, pathsNamedIn } from '../schema-registry-scan.mjs';

/** The generators that rebuild the two data-flow documents, run after every bake. */
export const GENERATORS = Object.freeze([
  { script: 'scripts/build-contract-seams.mjs', outputs: ['docs/contract-seams.json', 'docs/contract-seams.html'] },
  { script: 'scripts/build-schema-registry.mjs', outputs: ['docs/schema-registry.json', 'docs/schema-registry.md'] },
]);
const GENERATOR_SCRIPTS = new Set(GENERATORS.map((g) => g.script));

/** A repository data path: under data/ or public/, or the committed station inventory. */
const DATA_PATH = /^(?:data|public)\/|^src\/data\/inventory\.json$/;
const isDataPath = (p) => DATA_PATH.test(p);

/** The data/ and public/ file paths a bake's code (comments excluded) names in full: what it reads and writes. A path built from `${...}` is not named. */
export function pathsReadByBake(sourceText) {
  const code = blankComments(sourceText);
  const out = new Set();
  for (const m of code.matchAll(/(?<![\w$}/])(?:data|public)\/[A-Za-z0-9_./-]*\.(?:json|geojson|ndjson|png|jpg|bin|jsonl)\b/g)) out.add(m[0]);
  return [...out].sort(byCodePoint);
}

/** Every `scripts/build-*.mjs` under `rootDir`, by repository path, with its source text. */
export function readBakeSources(rootDir) {
  const out = {};
  for (const f of readdirSync(join(rootDir, 'scripts'))
    .filter((n) => /^build-.*\.mjs$/.test(n))
    .sort(byCodePoint))
    out[`scripts/${f}`] = readFileSync(join(rootDir, 'scripts', f), 'utf8');
  return out;
}

/**
 * The graph: `{ bakes: { [script]: { inputs, outputs, sources, manual } }, edges: { [script]: downstream scripts }, sourceBakes: { [key]: scripts } }`.
 * `bakeSources` maps each bake script path to its text (`readBakeSources`). The two generators are not bakes here; they are `GENERATORS`.
 * A bake is `manual` when it is the capture of a manual source (it downloads): `bakesFor` lists it only when that source itself changed.
 */
export function buildGraph(registry, bakeSources) {
  const bakes = {};
  for (const [script, text] of Object.entries(bakeSources)) {
    if (GENERATOR_SCRIPTS.has(script)) continue;
    const header = parseManipulationHeader(text);
    if (header === null) throw new Error(`${script} has no @manipulation header`);
    bakes[script] = {
      inputs: new Set(pathsNamedIn(header.in ?? '').filter(isDataPath)),
      outputs: new Set(pathsNamedIn(header.out ?? '').filter(isDataPath)),
      sources: new Set(),
      manual: false,
    };
  }
  const sourceBakes = {};
  for (const s of registry.sources) {
    const into = new Set();
    for (const b of s.bakes) {
      const node = bakes[b];
      if (!node) throw new Error(`${s.key} names the bake ${b}, which is not a scripts/build-*.mjs with a header`);
      // A derived source is what its bake writes; every other source is what its bakes read.
      for (const o of s.outputs) (s.kind === 'derived' ? node.outputs : node.inputs).add(o.path);
      if (s.manifest) node.inputs.add(s.manifest.path);
      node.sources.add(s.key);
      into.add(b);
    }
    const producer = s.capture !== null ? bakes[s.capture] : undefined;
    if (producer) {
      for (const o of s.outputs) producer.outputs.add(o.path);
      if (s.manifest) producer.outputs.add(s.manifest.path);
      producer.sources.add(s.key);
      if (s.freshness.unit === 'manual') producer.manual = true;
      into.add(s.capture);
    }
    sourceBakes[s.key] = [...into].sort(byCodePoint);
  }
  // A file travels with its siblings: a bake that names one output of a source (or one file of a schema-registry artifact group, such as a baked
  // image and its sidecar) reads the whole group. The groups come from the registry outputs and from ARTIFACTS in schema-registry-config.mjs.
  // The outputs of one bake are a group too: a bake that reads the baked image reads its sidecar, and the other way round (the terrain bake, whose outputs are no
  // longer the outputs of a registry source, because its input is now the pinned tile store).
  const groups = [
    ...registry.sources.map((s) => s.outputs.map((o) => o.path)),
    ...Object.values(artifactGroups).map((g) => g.filter((p) => !p.includes('*'))),
    ...Object.values(bakes).map((n) => [...n.outputs]),
  ].filter((g) => g.length > 1);
  for (const n of Object.values(bakes)) for (const g of groups) if (g.some((p) => n.inputs.has(p) && !n.outputs.has(p))) for (const p of g) if (!n.outputs.has(p)) n.inputs.add(p);
  // A path a bake both reads and writes (the property history) is its own state, not an edge to itself.
  const edges = {};
  for (const [a, na] of Object.entries(bakes)) {
    edges[a] = Object.entries(bakes)
      .filter(([b, nb]) => b !== a && [...na.outputs].some((p) => nb.inputs.has(p)))
      .map(([b]) => b)
      .sort(byCodePoint);
  }
  const freeze = (node) => ({ inputs: [...node.inputs].sort(byCodePoint), outputs: [...node.outputs].sort(byCodePoint), sources: [...node.sources].sort(byCodePoint), manual: node.manual });
  const graph = { bakes: Object.fromEntries(Object.entries(bakes).map(([k, v]) => [k, freeze(v)])), edges, sourceBakes };
  topologicalOrder(graph, Object.keys(graph.bakes));
  return graph;
}

/** The given bakes in an order where every bake comes after the bakes it reads from; ties by code point. Throws on a cycle. */
export function topologicalOrder(graph, scripts) {
  const wanted = new Set(scripts);
  const indegree = new Map([...wanted].map((s) => [s, 0]));
  for (const a of wanted) for (const b of graph.edges[a] ?? []) if (wanted.has(b)) indegree.set(b, (indegree.get(b) ?? 0) + 1);
  const ready = [...wanted].filter((s) => indegree.get(s) === 0).sort(byCodePoint);
  const out = [];
  while (ready.length > 0) {
    const s = ready.shift();
    out.push(s);
    for (const b of graph.edges[s] ?? []) {
      if (!wanted.has(b)) continue;
      indegree.set(b, indegree.get(b) - 1);
      if (indegree.get(b) === 0) {
        ready.push(b);
        ready.sort(byCodePoint);
      }
    }
  }
  if (out.length !== wanted.size) throw new Error(`the bakes form a cycle: ${[...wanted].filter((s) => !out.includes(s)).join(', ')}`);
  return out;
}

/**
 * The bakes to run after `changedKeys` changed, in topological order, and the generated documents to rebuild after them.
 * `{ bakes, skippedManual, documents, generators }`: `bakes` the order to run; `skippedManual` the downloading bakes downstream that are not run because
 * their own source did not change (they would fetch); `documents` the generated files; `generators` the scripts that write them. Nothing changed: all empty.
 */
export function bakesFor(graph, changedKeys) {
  const changed = new Set(changedKeys);
  for (const k of changed) if (!(k in graph.sourceBakes)) throw new Error(`no source ${JSON.stringify(k)} in the graph`);
  const reach = new Set();
  const skipped = new Set();
  const visit = (b, fromSource) => {
    if (reach.has(b) || skipped.has(b)) return;
    const node = graph.bakes[b];
    if (node.manual && !fromSource) {
      skipped.add(b);
      return;
    }
    reach.add(b);
    for (const d of graph.edges[b] ?? []) visit(d, false);
  };
  for (const k of [...changed].sort(byCodePoint)) for (const b of graph.sourceBakes[k]) visit(b, true);
  const bakes = topologicalOrder(graph, [...reach]);
  const any = bakes.length > 0;
  return {
    bakes,
    skippedManual: [...skipped].sort(byCodePoint),
    documents: any ? GENERATORS.flatMap((g) => g.outputs) : [],
    generators: any ? GENERATORS.map((g) => g.script) : [],
  };
}
