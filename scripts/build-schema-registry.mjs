#!/usr/bin/env node
// @manipulation build-schema-registry
//   in:     every .ts file under src/ and every .mjs file under scripts/ (except scripts/vendor/): the three TSDoc tags above each Zod schema and the
//           `@manipulation` header of each capture-*.mjs and build-*.mjs script; the code-hash maps in public/terrain/*.json (to say which files a baked
//           sidecar pins); the file lists in scripts/lib/schema-registry-config.mjs (kinds, the files a schema describes)
//   out:    docs/schema-registry.json (the manifest: one entry per schema boundary and per script, with coverage, the gaps, the building blocks and the
//           files that carry data between entries) and docs/schema-registry.md (the same data as tables, gaps first)
//   effect: preserves (the text of every tag and header is copied word for word, white space squashed; entries are added for resolved producers and
//           consumers, and nothing is dropped: an entry without all three tags is listed under `gaps`)
// @pocTriage: not a throwaway. This is the committed, deterministic registry of the data artifacts; test/schema-registry.test.ts regenerates it in
// memory and fails when a committed file differs, so a stale registry cannot reach the Pages deploy.
//
//   node scripts/build-schema-registry.mjs            write docs/schema-registry.json and docs/schema-registry.md
//   node scripts/build-schema-registry.mjs --check    regenerate in memory; exit 1 when either file differs (the staleness gate)
//
// DETERMINISM. No clock, no Math.random, no network, no read of a git-ignored folder. Entries and lists are sorted by code point. A second run
// writes the same bytes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSchemaRegistry, OUTPUT } from './lib/schema-registry.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const jsonPath = join(root, OUTPUT.json);
const markdownPath = join(root, OUTPUT.markdown);
const out = buildSchemaRegistry(root.replace(/\/$/, ''));
const { coverage } = out.manifest;

if (process.argv.includes('--check')) {
  const stale = [];
  if (!existsSync(jsonPath) || readFileSync(jsonPath, 'utf8') !== out.json) stale.push(OUTPUT.json);
  if (!existsSync(markdownPath) || readFileSync(markdownPath, 'utf8') !== out.markdown) stale.push(OUTPUT.markdown);
  if (stale.length > 0) {
    console.error(`STALE: ${stale.join(' and ')} differ from what the current source produces. Run: node scripts/build-schema-registry.mjs`);
    process.exit(1);
  }
  console.log(`${OUTPUT.json} and ${OUTPUT.markdown} match the current source (${coverage.annotated} of ${coverage.total} entries annotated, ${coverage.percent} percent).`);
} else {
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(jsonPath, out.json);
  writeFileSync(markdownPath, out.markdown);
  console.log(`wrote ${OUTPUT.json} (${out.json.length} bytes) and ${OUTPUT.markdown} (${out.markdown.length} bytes)`);
  console.log(`coverage: ${coverage.annotated} of ${coverage.total} entries annotated (${coverage.percent} percent), ${coverage.gaps} gaps, ${coverage.buildingBlocks} building blocks`);
}
