import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bakesFor, buildGraph, loadRegistry, pathsReadByBake, readBakeSources, topologicalOrder } from '../scripts/lib/update/index.mjs';

// The dependency graph of the data updater (issue #58, item dependency-graph), derived from the registry and the bakes' @manipulation headers.

const root = join(__dirname, '..');
const registry = loadRegistry();
const sources = readBakeSources(root);
const graph = buildGraph(registry, sources);
const GENERATED = ['docs/contract-seams.json', 'docs/contract-seams.html', 'docs/schema-registry.json', 'docs/schema-registry.md'];

describe('the graph', () => {
  it('lists every data/ or public/ file a bake names in its code among that bake inputs or outputs', () => {
    const offenders: string[] = [];
    for (const [script, text] of Object.entries(sources)) {
      const node = graph.bakes[script];
      if (!node) continue;
      const known = new Set([...node.inputs, ...node.outputs]);
      for (const p of pathsReadByBake(text)) if (!known.has(p)) offenders.push(`${script}: ${p}`);
    }
    expect(offenders).toEqual([]);
  });
  it('has a node for every bake script and none for the two generators', () => {
    expect(Object.keys(graph.bakes).length).toBe(Object.keys(sources).length - 2);
    expect(Object.keys(graph.bakes).some((b) => /build-(contract-seams|schema-registry)/.test(b))).toBe(false);
  });
  it('is acyclic', () => {
    expect(topologicalOrder(graph, Object.keys(graph.bakes)).length).toBe(Object.keys(graph.bakes).length);
  });
  it('finds the scanned path the test checks for (the scan is not a broken instrument that finds nothing)', () => {
    expect(pathsReadByBake(sources['scripts/build-lines.mjs'] ?? '')).toContain('data/raw/lines-rail.geojson');
    expect(pathsReadByBake("// data/raw/a.json\nconst x = 'data/raw/b.json';")).toEqual(['data/raw/b.json']);
  });
});

describe('bakesFor', () => {
  it('re-bakes the property table, then the documents, when a property source changes', () => {
    expect(bakesFor(graph, ['county-lots'])).toEqual({
      bakes: ['scripts/build-property.mjs'],
      skippedManual: [],
      documents: GENERATED,
      generators: ['scripts/build-contract-seams.mjs', 'scripts/build-schema-registry.mjs'],
    });
  });
  it('orders the bakes: the buildings before the property table that links to them', () => {
    expect(bakesFor(graph, ['buildings-overture']).bakes).toEqual(['scripts/build-buildings.mjs', 'scripts/build-property.mjs']);
  });
  it('re-bakes the lines before the ways, which compare the streets with the routes', () => {
    expect(bakesFor(graph, ['roads-rail-tiger']).bakes).toEqual(['scripts/build-lines.mjs', 'scripts/build-openspace.mjs', 'scripts/build-ways.mjs']);
  });
  it('re-bakes everything downstream of the terrain, terrain first, and names the downloading bakes it does not run', () => {
    const out = bakesFor(graph, ['elevation-terrarium']);
    expect(out.bakes[0]).toBe('scripts/build-terrain.mjs');
    expect(out.bakes).toContain('scripts/build-property.mjs');
    expect(out.skippedManual).toEqual(['scripts/build-canopy.mjs', 'scripts/build-imagery.mjs']);
    expect(out.bakes.indexOf('scripts/build-buildings.mjs')).toBeLessThan(out.bakes.indexOf('scripts/build-property.mjs'));
  });
  it('runs nothing for an unchanged set and refuses an unknown key', () => {
    expect(bakesFor(graph, [])).toEqual({ bakes: [], skippedManual: [], documents: [], generators: [] });
    expect(() => bakesFor(graph, ['no-such-source'])).toThrow(/no source/);
  });
  it('gives a live feed no bake', () => {
    expect(bakesFor(graph, ['weather-nws']).bakes).toEqual([]);
  });
});
