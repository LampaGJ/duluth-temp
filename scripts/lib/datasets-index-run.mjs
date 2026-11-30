// @pocTriage: not a throwaway. The file side of the dataset index generator (issue #58, item datasets-index-from-registry): gathers the inputs of
// scripts/lib/datasets-index.mjs from a repository root through ONE reader that refuses a git-ignored path, so the committed index cannot depend on a file that
// exists only on one machine (the capture cache, the baked property files).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ignoredBy, renderDatasetsIndex } from './datasets-index.mjs';
import { buildGraph, readBakeSources } from './update/graph.mjs';
import { loadRegistry } from './update/registry.mjs';
import { REGISTRY_NOTES } from './update/registry-notes.mjs';

/** The generated document and the hand-written frame it is made from, by repository path. */
export const INDEX_PATH = 'docs/datasets.md';
export const TEMPLATE_PATH = 'scripts/lib/datasets-index.template.md';

/**
 * A reader of repository files: `readText(path)` returns the text, or null when the file is absent, and THROWS for a git-ignored path (the generator must
 * never read one). Every path asked for is pushed on `reads`, for a test that proves the rule.
 */
export function guardedReader(root, isIgnored, reads = []) {
  return (path) => {
    reads.push(path);
    if (isIgnored(path)) throw new Error(`the dataset index generator read ${path}, which .gitignore ignores: the index would differ on a clean checkout`);
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
  };
}

/** The index text a repository at `root` produces. `reads` collects every path read through the guarded reader. */
export function renderFromRoot(root, { reads = [], notes = REGISTRY_NOTES, registry = loadRegistry() } = {}) {
  const plain = (path) => readFileSync(join(root, path), 'utf8');
  const ignored = ignoredBy(plain('.gitignore'));
  const readText = guardedReader(root, ignored, reads);
  const template = readText(TEMPLATE_PATH);
  if (template === null) throw new Error(`the template ${TEMPLATE_PATH} is missing`);
  const inventoryText = readText('src/data/inventory.json');
  if (inventoryText === null) throw new Error('src/data/inventory.json is missing');
  const scripts = JSON.parse(readText('package.json') ?? '{}').scripts ?? {};
  const graph = buildGraph(registry, readBakeSources(root));
  return renderDatasetsIndex({ registry, notes, template, readText, inventory: JSON.parse(inventoryText), graph, scripts, ignored });
}
