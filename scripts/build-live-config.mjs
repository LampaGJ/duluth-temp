// @manipulation build-live-config
//   in:     the browser-live entries and limits of scripts/lib/update/registry-live.mjs
//   out:    src/data/liveConfig.generated.ts (committed): the refresh timers, request timeout, grid sizes and Open-Meteo point budget the page reads
//   effect: preserves (a deterministic rendering of the registry values; nothing is fetched, no clock or random source is read)
// @pocTriage: not a throwaway. The generator of the browser's live-feed configuration (issue #58, item now-data-through-registry).
//
//   node scripts/build-live-config.mjs                  write src/data/liveConfig.generated.ts
//   node scripts/build-live-config.mjs --check          exit 1 when the committed module differs from what the registry produces; writes nothing
//   node scripts/build-live-config.mjs --out <file>     write (or, with --check, compare) another file
//
// Exit: 0 written or current; 1 stale (--check); 2 usage or a registry the page cannot follow (scripts/lib/live-config.mjs names the feed).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GENERATED_PATH, renderLiveConfig } from './lib/live-config.mjs';
import { LIVE_LIMITS, LIVE_SOURCES } from './lib/update/registry-live.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'usage: node scripts/build-live-config.mjs [--check] [--out <file>]';
const args = process.argv.slice(2);
let check = false;
let out = join(root, GENERATED_PATH);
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
  text = renderLiveConfig(LIVE_SOURCES, LIVE_LIMITS);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}

if (check) {
  const committed = existsSync(out) ? readFileSync(out, 'utf8') : null;
  if (committed !== text) {
    console.error(`${out} is stale: it differs from what scripts/lib/update/registry-live.mjs produces. Run: npm run build:live-config`);
    process.exit(1);
  }
  console.log(`${out} is current.`);
  process.exit(0);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, text);
console.log(`wrote ${out}`);
