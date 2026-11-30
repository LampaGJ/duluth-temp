#!/usr/bin/env node
// @manipulation build-datasets-index
//   in:     the source registry and hosts table (scripts/lib/update/registry.mjs, registry-live.mjs, hosts.mjs), the hand-written notes beside it
//           (scripts/lib/update/registry-notes.mjs), the hand-written frame (scripts/lib/datasets-index.template.md), the committed capture manifests named by the
//           registry (data/raw/*-inputs.json, src/data/inventory.json), the bake headers (scripts/build-*.mjs, for the dependency graph), package.json (script names)
//           and .gitignore
//   out:    docs/datasets.md (the dataset index the Duluth civic data agent reads first)
//   effect: preserves (every fact is copied or computed from the inputs by calendar arithmetic and counting; the hand-written prose is moved verbatim; nothing is
//           dropped, and a registry source with no note, or a note with no source, stops the script)
// @pocTriage: not a throwaway. The generator of the dataset index (issue #58, item datasets-index-from-registry); test/datasets-index.test.ts regenerates it in
// memory and fails when the committed file differs, so a stale index cannot reach the Pages deploy.
//
//   node scripts/build-datasets-index.mjs                write docs/datasets.md
//   node scripts/build-datasets-index.mjs --check        exit 1 when docs/datasets.md differs from what the inputs produce; writes nothing
//   node scripts/build-datasets-index.mjs --out <file>   write (or, with --check, compare) another file
//
// THE SPLIT, per label, is stated in scripts/lib/datasets-index.mjs: Publisher, Source, Access, Count, Fields kept, Freshness, Terms and In this repo start with
// a head generated from the registry, the hosts, the manifests and the graph; What it is for here, Unit of record, Field notes, Join keys, Coverage and Limits
// are the hand-written notes.
//
// DETERMINISM. No clock, no Math.random, no network, and no read of a git-ignored path (the reader throws on one, so a clean checkout gives the same bytes).
// Exit: 0 written or current; 1 stale (--check); 2 usage or inputs that do not fit (a source without a note, an unknown marker range).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDEX_PATH, renderFromRoot } from './lib/datasets-index-run.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const USAGE = 'usage: node scripts/build-datasets-index.mjs [--check] [--out <file>]';
const args = process.argv.slice(2);
let check = false;
let out = join(root, INDEX_PATH);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--check') check = true;
  else if (args[i] === '--out' && args[i + 1] !== undefined) out = resolve(args[++i]);
  else {
    console.error(`unknown argument ${JSON.stringify(args[i])}\n${USAGE}`);
    process.exit(2);
  }
}

let text;
try {
  text = renderFromRoot(root);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}

if (check) {
  const committed = existsSync(out) ? readFileSync(out, 'utf8') : null;
  if (committed !== text) {
    console.error(`${out} is stale: it differs from what the registry, the manifests and scripts/lib/update/registry-notes.mjs produce. Run: npm run build:datasets`);
    process.exit(1);
  }
  console.log(`${out} is current.`);
  process.exit(0);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, text);
console.log(`wrote ${out} (${text.length} bytes)`);
