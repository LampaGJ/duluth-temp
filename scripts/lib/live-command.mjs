// @manipulation update-live
//   in:     the live browser feeds of the source registry (scripts/lib/update/registry-live.mjs), src/data/inventory.json, the page's own address builders and parsers
//           (scripts/lib/page-code.mjs), the `--date` and `--instant` arguments, and one answer per address through the fetch engine
//   out:    nothing by default (a health pass pins nothing); with `--refresh-fixtures` the test fixtures and test/fixtures/manifest.json, moved into place together
//           (scripts/lib/fixtures-assemble.mjs); and reports/update/<run key>.json (git-ignored)
//   effect: reduces (a health pass keeps counts; the fixtures keep a few records and only the fields the page schemas read)
// @pocTriage: not a throwaway. The `--class now` half of scripts/update.mjs (issue #58, item now-data-through-registry): a health pass over the live feeds, and the
// refresh of the test fixtures. scripts/update.mjs creates the clock, the sleeper and the transport and hands them in; this file reads no clock.
//
//   node scripts/update.mjs --date D --class now --instant T [--only weather-nws,...] [--plan] [--max-requests N]    the health pass
//   node scripts/update.mjs --date D --class now --instant T --refresh-fixtures [--only-wind]                       the test fixtures
//
// THE HEALTH PASS asks ONE request per address (the station list and three stations for NWS, not all of the inventory), reads each answer with the page's parser,
// and reports per feed the status, the record count, the records the page's `refused` rule left out and the newest observation. It never retries (its request budget
// is its number of addresses) and does not ask a host again after a refusal. It pins nothing. EXIT: 0 every feed read; 3 a feed was stopped or skipped; 4 the page
// would read a feed as an error.
// THE FIXTURE REFRESH asks what scripts/capture-fixtures.mjs asked, assembles the fixtures with the same pure functions, and pins the set in one move. A feed that
// stops, or an answer the page schema would not read, writes nothing. EXIT: 0 written; 3 stopped; 4 an answer the page could not read.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assembleFixtures, fixtureAnswers, pinFixtures } from './fixtures-assemble.mjs';
import { liveFeeds, requestCount } from './live-feeds.mjs';
import { healthExitCode, healthLines, healthReport, runFeeds } from './live-health.mjs';
import { createEngine, nodeStagingIo } from './update/engine.mjs';

/** One feed of a fixture refresh: how many requests it made, or why it was stopped or skipped (a status that `healthExitCode` reads). */
function refreshEntry({ feed, fetch, skipped }) {
  const key = feed.key;
  if (skipped !== null) return { key, status: 'skipped', note: skipped };
  if (fetch.status === 'stopped') return { key, status: 'stopped', code: fetch.stop.code, note: `stopped (${fetch.stop.code}): ${fetch.stop.message}` };
  return { key, status: 'ok', note: `${fetch.requests} requests` };
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** A mistake in the command line: scripts/update.mjs prints it with the usage text and exits 2. */
export class LiveUsageError extends Error {}

/**
 * Run the live half of the command. `args`: the parsed command line (`date`, `cadence`, `only`, `instant`, `plan`, `maxRequests`, `refreshFixtures`, `onlyWind`).
 * `deps`: `{ transport, sleep, now, elapsedMs, loadPage }` (`loadPage()` gives `{ page, close }`, see scripts/lib/page-code.mjs; `elapsedMs()` is the CLI's
 * monotonic clock, used only for the report's timing block). Returns `{ exitCode, lines }`; the caller prints the lines and exits.
 */
export async function runLiveCommand({ args, root, registry, deps }) {
  const mode = args.refreshFixtures ? 'fixtures' : 'health';
  const instantOk = args.instant !== null && INSTANT.test(args.instant) && !Number.isNaN(Date.parse(args.instant));
  if (!instantOk && (mode === 'health' || args.instant !== null)) throw new LiveUsageError('a health pass needs --instant, an ISO-8601 UTC time ending in Z (the time the page would ask at)');
  if (args.refreshFixtures && args.only !== null) throw new LiveUsageError('--refresh-fixtures asks every feed the fixtures need: it takes no --only');
  const liveKeys = registry.sources.filter((s) => s.kind === 'browser-live').map((s) => s.key);
  for (const k of args.only ?? []) if (!liveKeys.includes(k)) throw new LiveUsageError(`--only names ${k}, which is not a live feed (${liveKeys.join(', ')})`);

  const loaded = await deps.loadPage();
  try {
    const { page } = loaded;
    const inventory = page.schemas.InventorySchema.parse(JSON.parse(readFileSync(join(root, 'src/data/inventory.json'), 'utf8')));
    const feeds = liveFeeds({ registry, page, inventory, mode }).filter((f) => args.only === null || args.only.includes(f.key));
    if (feeds.length === 0) throw new LiveUsageError('no live feed is selected');
    const total = requestCount(feeds);
    const lines = [];
    const heading = mode === 'health' ? `health pass at ${args.instant}` : `fixture refresh for ${args.date}${args.onlyWind ? ' (wind fixtures only)' : ''}`;

    if (args.plan) {
      lines.push(`${heading}: ${feeds.length} feeds, ${total} requests. --plan: nothing was asked. It would ask:`);
      for (const f of feeds) {
        lines.push(`  ${f.key} (${f.source.hosts[0]}):`);
        for (const a of f.asks) lines.push(`    GET ${a.url}`);
      }
      return { exitCode: 0, lines };
    }

    const runKey = `${args.date}-live-${mode}-${sha256(`${args.instant}|${args.onlyWind}|${feeds.map((f) => f.key).join(',')}`).slice(0, 12)}`;
    const io = nodeStagingIo(join(root, 'data/cache/.staging'));
    const engine = createEngine({ registry, transport: deps.transport, sleep: deps.sleep, now: deps.now, io, runKey, maxRequests: args.maxRequests ?? total });
    const results = await runFeeds({ engine, feeds });
    io.remove(runKey);
    // The fixture refresh reads no feed with the page's parser (the fixtures are checked against the page's schemas when they are assembled), so it needs no instant.
    const entries = mode === 'health' ? healthReport({ results, page, inventory, instant: args.instant }) : results.map(refreshEntry);
    const made = results.reduce((n, r) => n + (r.fetch?.requests ?? 0), 0);
    lines.push(`${heading}: ${feeds.length} feeds, ${made} requests made (at most ${total}).`, ...(mode === 'health' ? healthLines(entries) : entries.map((e) => `${e.key.padEnd(16)} ${e.note}`)));

    let exitCode = healthExitCode(entries);
    let wrote = [];
    if (mode === 'fixtures') {
      exitCode = 0;
      try {
        const previousPath = join(root, 'test/fixtures/manifest.json');
        const assembled = assembleFixtures({
          inventory,
          answers: fixtureAnswers(results),
          date: args.date,
          onlyWind: args.onlyWind,
          previousManifestText: args.onlyWind && existsSync(previousPath) ? readFileSync(previousPath, 'utf8') : null,
        });
        wrote = pinFixtures(root, assembled);
        lines.push(...assembled.warnings, ...wrote.map((p) => `wrote ${p}`));
      } catch (err) {
        exitCode = results.some((r) => r.skipped !== null || r.fetch?.status === 'stopped') ? 3 : 4;
        lines.push(`nothing was written: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    mkdirSync(join(root, 'reports/update'), { recursive: true });
    const report = { kind: mode, date: args.date, instant: args.instant, runKey, feeds: entries, wrote, exitCode, timing: { durationMs: Math.round(deps.elapsedMs()) } };
    writeFileSync(join(root, `reports/update/${runKey}.json`), `${JSON.stringify(report, null, 2)}\n`);
    lines.push(`report: reports/update/${runKey}.json`);
    return { exitCode, lines };
  } finally {
    await loaded.close();
  }
}
