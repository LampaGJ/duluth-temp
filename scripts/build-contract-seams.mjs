#!/usr/bin/env node
// @manipulation build-contract-seams
//   in:     the source files the register cites (scripts/lib/contract-seams-register.mjs names each by an anchor text, not a line number), the
//           scripts and ./lib files of every capture and bake (for the determinism sweep), the vendored d3 files in scripts/vendor/ (for the
//           Sankey layout), and the directory listings of public/terrain, data/authored, test/fixtures and data/cache
//   out:    docs/contract-seams.json (the manifest, schemaVersion 3, with a sha256 over the cited source set) and docs/contract-seams.html
//           (a self-contained page: Sankey, parity view, coverage matrix, tables; no script, no network)
//   effect: expands (a few thousand source lines become one record per seam, one per gate side, with their citations)
// @pocTriage: not a throwaway. This is the committed, deterministic survey of the data-contract seams; the test test/contract-seams.test.ts
// regenerates it in memory and fails when a committed file differs.
//
//   node scripts/build-contract-seams.mjs            write docs/contract-seams.json and docs/contract-seams.html
//   node scripts/build-contract-seams.mjs --check    regenerate in memory; exit 1 when either file differs (the staleness gate)
//
// DETERMINISM. No clock, no Math.random, no network. The date in the manifest is a constant of the register. When a cited line has moved
// the generator re-finds it by its anchor; when the anchor is gone it stops, and the register must be updated by a person who read the code.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContractSeams } from './lib/contract-seams.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const jsonPath = join(root, 'docs', 'contract-seams.json');
const htmlPath = join(root, 'docs', 'contract-seams.html');
const out = buildContractSeams(root);

if (process.argv.includes('--check')) {
  const stale = [];
  if (!existsSync(jsonPath) || readFileSync(jsonPath, 'utf8') !== out.json) stale.push('docs/contract-seams.json');
  if (!existsSync(htmlPath) || readFileSync(htmlPath, 'utf8') !== out.html) stale.push('docs/contract-seams.html');
  if (stale.length > 0) {
    console.error(`STALE: ${stale.join(' and ')} differ from what the current source produces. Run: node scripts/build-contract-seams.mjs`);
    process.exit(1);
  }
  console.log('docs/contract-seams.json and docs/contract-seams.html match the current source.');
} else {
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(jsonPath, out.json);
  writeFileSync(htmlPath, out.html);
  console.log(`wrote docs/contract-seams.json (${out.json.length} bytes) and docs/contract-seams.html (${out.html.length} bytes)`);
}
