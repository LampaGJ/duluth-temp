---
type: spec
status: superseded
title: One data updater for every fetch
goal: Every data fetch in the project, from live weather to weekly property records to rarely refreshed base layers, runs through one deterministic, resumable, reporting updater driven by a single declaration of each source.
items:
  - id: source-registry
    title: Declare every data source once
    tier: architecture
    needs: []
  - id: request-plan
    title: Pure request plans for batching, paging and fan-out
    tier: architecture
    needs: [source-registry]
  - id: fetch-engine
    title: One fetch engine with pacing, retries, stop rules and a resumable journal
    tier: architecture
    needs: [request-plan]
  - id: assemble-and-pin
    title: Assemble, validate and pin a source atomically
    tier: architecture
    needs: [fetch-engine]
  - id: freshness-policy
    title: Per-source freshness rules and the update plan
    tier: architecture
    needs: [source-registry]
  - id: dependency-graph
    title: Sources to bakes to artifacts as one graph
    tier: architecture
    needs: [source-registry]
  - id: update-command
    title: The single entry point
    tier: architecture
    needs: [assemble-and-pin, freshness-policy, dependency-graph]
  - id: replay-tests
    title: Prove determinism by replaying recorded responses
    tier: feature
    needs: [assemble-and-pin]
  - id: run-report
    title: Run report, job summary and heartbeat
    tier: feature
    needs: [update-command]
  - id: change-and-guard-hooks
    title: Change detection and degraded-feed guards per source
    tier: feature
    needs: [assemble-and-pin]
  - id: migrate-light-sources
    title: Move the single-request and paged map-service sources onto the updater
    tier: feature
    needs: [update-command]
  - id: migrate-portal-sources
    title: Move the city portal sources onto the updater
    tier: feature
    needs: [update-command]
  - id: migrate-heavy-sources
    title: Move the heavy sources onto the updater
    tier: feature
    needs: [update-command]
  - id: now-data-through-registry
    title: Drive the live browser feeds from the same registry
    tier: feature
    needs: [source-registry, update-command]
  - id: scheduled-update-workflow
    title: One scheduled workflow for every cadence
    tier: feature
    needs: [update-command, run-report, change-and-guard-hooks, migrate-light-sources, migrate-portal-sources]
  - id: datasets-index-from-registry
    title: Generate and check the dataset index from the registry
    tier: polish
    needs: [migrate-light-sources, migrate-portal-sources, migrate-heavy-sources, now-data-through-registry]
  - id: retire-old-entry-points
    title: Retire the superseded scripts and workflows
    tier: polish
    needs: [scheduled-update-workflow, migrate-heavy-sources, now-data-through-registry]
  - id: operator-ergonomics
    title: Explain, estimate and status commands
    tier: polish
    needs: [run-report]
constraints:
  - Every step that changes data is deterministic committed code. No clock, no random source and no locale-dependent sort inside a capture, an assembly or a bake. The date (and, for live data, the instant) is an argument.
  - Waiting is not data. The engine may sleep between requests and write heartbeat lines with wall-clock times, but no wall-clock value may enter a pinned file, a manifest or a baked artifact.
  - The same pinned inputs and the same code give byte-identical outputs. A replay record of input hash, code hash and output hash exists for every source and every bake.
  - Foreign data is parsed at the boundary with a strict Zod 4 schema. An unexpected attribute fails the capture. A zero from a broken source must never look like a source that found nothing.
  - A capture requests only the fields the bake reads. No editor fields, no OpenStreetMap meta.
  - Owner-bearing property records are a cache refreshed from the source and never stored in git.
  - Courtesy to publishers is a rule, not a default. One request at a time per host, a declared minimum interval per host, a request budget per run, a stop on HTTP 403, 429 or anything that looks like a bot check, and no fetch at all while a source is inside its freshness interval.
  - Query only. No sign-in, no key, no account, no write endpoint.
  - Wire existing libraries for retry, rate limiting and response replay. Custom code is the registry, the plans and the assembly rules, which are this project's own logic.
  - A partial run never changes a pinned file. A source is replaced whole or not at all.
tracker: github
related: [../datasets.md, ../contract-seams.json, ../schema-registry.md, ../../scripts/lib/cache-policy.mjs, ../../scripts/refresh-property.mjs]
---

# One data updater for every fetch

**Built.** All 18 items were built and landed on 2026-11-30 (issue #58). This file is the record of the plan: sentences that say "today" describe the state before the build. The current description is the repository `CLAUDE.md` ("Data updater"), `node scripts/update.mjs --status --date YYYY-MM-DD`, `--explain <key>` and the generated [dataset index](../datasets.md).

**TL;DR.** Today each data source has its own capture script, its own paging loop and its own idea of when it is stale. Two scheduled jobs and one deploy step each refresh a different subset. This spec replaces that with one updater. Every source is declared once in a registry. A pure function turns a declaration into a request plan. One engine runs plans politely, journals every batch so an interrupted run resumes, and pins a source only when it is complete and valid. One command decides what is due, fetches it, re-bakes what depends on it, detects what changed and reports. The live weather feeds the browser reads are declared in the same registry, so "now" data and weekly data follow one set of rules.

Requested by the maintainer on 2026-11-30: "plan a comprehensive data updater subroutine that all our data fetches are run through, whether now-data like weather or weekly like property changes... it should be as lightweight - heavyweight as needed with batching, resume, reporting etc. -- all must be deterministic scripts".

**What exists today (the starting point)**

| Class | Sources | How they are fetched now |
|---|---|---|
| Now (seconds to an hour) | NWS, Iowa Environmental Mesonet, Ambient Weather, NOAA CO-OPS, USGS water, Open-Meteo grid, point and outer grid | By the browser (`src/data/sources/*.ts`, `src/data/openMeteo.ts`, `src/data/outerModel.ts`), timed by `src/ui/refresh.ts` with a request budget |
| Weekly | Station inventory; county lots; city rental licences, inspections and demolition permits; county tax records | `.github/workflows/inventory.yml`; `scripts/refresh-property.mjs` with `scripts/lib/cache-policy.mjs` |
| Rare (months) | TIGERweb roads and rail; OpenStreetMap ways, bridges and airports; city trails, streams and parks; county right-of-way and centrelines; neighborhoods and areas; Overture buildings | One `scripts/capture-*.mjs` each, run by hand |
| Heavy, by hand | Elevation tiles, aerial imagery, lidar canopy | Bakes that download inside the bake (`build-terrain`, `build-imagery`, `build-canopy`) |

The weight classes this spec must serve, lightest first: one request that returns one document; a fixed number of pages; pages whose count is known only from the first answer; a keyword fan-out with de-duplication; a long paged capture of tens of megabytes; an external query engine or a tile mosaic of hundreds of files.

## source-registry — Declare every data source once

**Goal**: Give every source one declaration that the updater, the browser, the documentation and the tests all read. Today a source's address, fields, cadence, pacing and terms are spread over a script, a manifest, a workflow and three documents, and they drift.

**Acceptance**:
- One module declares every source listed in `docs/datasets.md`, each with: a stable key; publisher; kind (`document`, `paged`, `counted-paged`, `keyword-fanout`, `overpass`, `tiles`, `engine-query`, `browser-live`); cadence class (`now`, `hourly`, `daily`, `weekly`, `quarterly`, `manual`); freshness interval; host and minimum interval per request; request budget; the request parameters; the strict response schema; the fields kept; the output path and whether it is committed or cache; the manifest form; terms and credit line; and the bakes that read it.
- The registry itself is parsed by a Zod schema at load, and a test fails when a declared schema, script or path does not exist.
- A test fails when a file under `data/raw/` or `data/cache/` that a script writes has no registry entry, and when a registry entry names a source no code reads.
- Adding a new source of an existing kind needs a registry entry and a response schema, and no new fetch loop.

**Touches**: new `scripts/lib/sources/` (registry, kinds, schema); `src/data/schemas.ts` and `scripts/lib/*.mjs` (schemas referenced, not copied); `docs/datasets.md`.

**Open gaps**: Whether the registry is one TypeScript module that both Node scripts and the browser import, or a JSON file with a generated typed wrapper. The browser bundle must not pull in script-only code.

## request-plan — Pure request plans for batching, paging and fan-out

**Goal**: Turn a declaration into the exact ordered list of requests, as a pure function, so a plan can be printed, counted, tested and resumed without touching the network.

**Acceptance**:
- For each kind there is a pure planner. A static kind (`document`, `paged` with a known page count, `tiles`) returns the full ordered list from the declaration and the date. A dynamic kind (`counted-paged`, `keyword-fanout`) is a step function: given the declaration and the responses so far, it returns the next request or "done".
- Every request has a stable identity: a hash of method, address, headers that matter and body. The same declaration and the same prior responses always give the same next request.
- A planner states its completeness rule (for example: the count of unique ids equals the total the first page reported; or the id list from an ids-only query equals the ids received).
- Unit tests cover each kind with fixtures, including the edges met so far: a server that ignores a type filter and returns everything, a page limit below the page size asked for, a service without pagination that must be chunked by id ranges, and a total that changes mid-run.

**Touches**: new `scripts/lib/update/plan-*.mjs`; fixtures under `test/fixtures/update/`.

**Open gaps**: none

## fetch-engine — One fetch engine with pacing, retries, stop rules and a resumable journal

**Goal**: Run any plan through one engine that is polite to the publisher, survives an interruption and never guesses. This replaces the paging loops in the capture scripts.

**Acceptance**:
- One request at a time per host, never faster than the host's declared minimum interval, with the project's User-Agent.
- Retries are bounded and their waits are a fixed schedule with no random jitter. A `Retry-After` answer is honoured once. HTTP 403, 429 after the allowed retry, or a body that fails the bot-check heuristic stops the source at once with a named reason.
- Every completed batch is written to a staging folder for the run with its sha256, and a line is appended to a journal: batch index, request identity, status, byte count, hash. No timestamp is written into the journal.
- A second invocation with the same run key replays the plan and skips every batch whose staged file exists and matches its journal hash. A test interrupts a ten-batch fixture run after batch six and shows the resumed run makes exactly four requests and yields the same staged set as an uninterrupted run.
- A per-run request budget is enforced across all sources; when it is reached the run stops cleanly and reports what remains.
- The engine has no knowledge of any one source.

**Touches**: new `scripts/lib/update/engine.mjs`; `scripts/lib/capture.mjs` (User-Agent, shared fetch); staging under `data/cache/.staging/` (git-ignored).

**Open gaps**: Library choice. The maintainer's rule is to wire existing libraries here. Candidates to verify before choosing: Node's own `undici` retry agent; `p-retry` with randomisation turned off, with `p-queue` or `bottleneck` for per-host pacing. The choice must allow a fixed backoff schedule and must not add a dependency to the browser bundle.

## assemble-and-pin — Assemble, validate and pin a source atomically

**Goal**: Make "the source is updated" one all-or-nothing step, so a half-fetched or malformed capture can never replace a good one.

**Acceptance**:
- Assembly is a pure function from the ordered staged batches to the pinned bytes: it applies the completeness rule, the strict schema, the field reduction and a stable sort, and writes with fixed formatting.
- The pinned file and its manifest are written to temporary names and moved into place together only after every check passes. On any failure the previous pinned file and manifest are untouched, and the staging folder is kept for inspection.
- The manifest records source key, the request plan's hash, the capture date passed in, record count, byte count, sha256, the code hashes of the planner, schema and assembler, and the credit. It is validated by the inputs-manifest schema before writing.
- Running assembly twice over the same staged batches gives byte-identical output.
- The emitter validates what it writes and each consumer parses what it reads, on both sides of every seam.

**Touches**: new `scripts/lib/update/assemble.mjs`; `scripts/lib/inputs-manifest.mjs`; `scripts/lib/bake-gate.mjs`.

**Open gaps**: none

## freshness-policy — Per-source freshness rules and the update plan

**Goal**: Decide what is due from declared intervals and recorded capture dates, with no clock in the script, so "nothing to do" costs no request and every run is explainable.

**Acceptance**:
- A pure function takes the registry, the manifests on disk and the date (and instant, for sub-daily classes) and returns, per source: fresh until when, or due and why (missing, expired, forced, upstream of a forced bake).
- It generalises `scripts/lib/cache-policy.mjs`: the property sources' 7-day rule becomes five registry entries and the existing tests still pass against the new function.
- A date earlier than a recorded capture date is an error, not "fresh".
- `--plan` prints the decision for every source and the exact requests it would make, and makes none.

**Touches**: `scripts/lib/cache-policy.mjs` (absorbed), new `scripts/lib/update/due.mjs`, `test/cache-policy.test.ts`.

**Open gaps**: Intervals for the rare sources are not decided. Proposed defaults: station inventory 7 days; property sources 7 days; OpenStreetMap ways, city trails, streams and parks, county right-of-way 90 days; TIGERweb, neighborhoods and Overture buildings 180 days; terrain, imagery and canopy manual only.

## dependency-graph — Sources to bakes to artifacts as one graph

**Goal**: Know which bakes and generated documents depend on which sources, so an update re-bakes exactly what changed, in the right order, and nothing else.

**Acceptance**:
- The graph is derived from the registry and from each bake's declared inputs and outputs (the existing `@manipulation` headers and the schema registry's producer and consumer links), not hand-kept in a second place. A test fails when a bake reads a file the graph does not list.
- Given a set of changed sources, a pure function returns the bakes to run in topological order, followed by the generated manifests (`docs/contract-seams.*`, `docs/schema-registry.*`).
- A bake runs only when one of its input hashes differs from the hash its last output recorded. An unchanged source triggers no bake.
- Bakes that download inside the bake (`build-terrain`, `build-imagery`, `build-canopy`) are split: the download becomes a source in the registry and the bake reads only pinned inputs.

**Touches**: `scripts/build-*.mjs`, `scripts/lib/schema-registry*.mjs`, new `scripts/lib/update/graph.mjs`.

**Open gaps**: Splitting the three downloading bakes changes their pinned inputs. Their outputs must stay byte-identical, which needs one supervised run each with network access.

## update-command — The single entry point

**Goal**: One command an operator or a workflow runs for every kind of update, light or heavy, with predictable flags and exit codes.

**Acceptance**:
- `node scripts/update.mjs --date YYYY-MM-DD` runs everything that is due. Flags: `--class <cadence>`, `--only <keys>`, `--plan` (print, do nothing), `--force`, `--resume <run key>`, `--max-requests <n>`, `--no-bake`, and `--instant <ISO time>` for sub-daily classes.
- The run key is derived from the date, the selected sources and the plan hashes, so the same invocation resumes the same run.
- Order of work per source: decide due, plan, fetch, assemble and pin, change hooks, then bakes for the union of changed sources, then generated manifests.
- Exit codes: 0 done or nothing due; 1 a guard refused a change; 2 usage; 3 stopped by a publisher or a budget with work remaining; 4 a schema or completeness failure.
- `npm run update` and the existing `npm run refresh:property` and `npm run capture:*` names call it with the matching selection.
- The script reads no clock. A test greps the updater's code for the determinism hazards and finds none outside the heartbeat helper.

**Touches**: new `scripts/update.mjs`; `package.json`; `scripts/refresh-property.mjs` (becomes a thin alias).

**Open gaps**: none

## replay-tests — Prove determinism by replaying recorded responses

**Goal**: Make "deterministic" a test result. A recorded set of responses, replayed, must give the same pinned bytes every time, on every machine.

**Acceptance**:
- For each kind, and for at least one real source of each kind, a small recorded response set lives under `test/fixtures/update/` (reduced to a few records, with no party names: synthetic values where the source carries names).
- A test runs the plan, the engine against the recording and the assembly, twice, and compares sha256 of the pinned file and manifest.
- A test shows that a recording with one renamed field, one extra attribute and one missing page each fail with a message that names the source, the batch and the field.
- The recordings are refreshed only by a command that prints what changed.

**Touches**: `test/update-*.test.ts`, `test/fixtures/update/`.

**Open gaps**: Library for response replay (for example `msw` or `nock`), to be verified against the engine's HTTP client before choosing; or the engine takes its fetch function as an argument and the tests pass a recording reader, which needs no library.

## run-report — Run report, job summary and heartbeat

**Goal**: After any run, a person or a workflow can see at a glance what was fresh, what was fetched, what changed, what was refused and what failed, without reading logs.

**Acceptance**:
- Every run writes a machine-readable report and a short readable summary: per source the decision, requests made, bytes, records, change counts by kind, guard verdicts, bakes run and their output hashes, and for a stopped source the exact reason and what remains.
- The report is deterministic except for one clearly separated `timing` block (durations and wall-clock times), which no test and no data file reads.
- In a workflow the summary is appended to the job summary. Locally it prints to the terminal.
- A long run writes heartbeat progress in the form the project's long-script rule requires, with a count of batches done and total where the plan is static.

**Touches**: new `scripts/lib/update/report.mjs`; `reports/` (git-ignored).

**Open gaps**: none

## change-and-guard-hooks — Change detection and degraded-feed guards per source

**Goal**: Give every source the two protections two of them have today: a guard that refuses a capture that looks like an upstream outage, and a record of what changed between captures.

**Acceptance**:
- A source may declare a record key and a guard rule. The generic guard refuses a new capture that loses more than a declared share of keyed records or empties a declared group, exactly as `scripts/lib/inventory-diff.mjs` does for the station inventory, which is re-expressed as a registry rule with its tests unchanged.
- A source may declare a change hook. The property lot table's hook is `scripts/lib/property-changes.mjs` (issue #56). A hook receives the previous and the new pinned data and returns change records; the updater appends them to that source's history and reports the counts.
- A refused capture leaves the previous pinned file in place and exits with the guard's code.
- Hooks are pure and tested without the network.

**Touches**: `scripts/lib/inventory-diff.mjs`, `scripts/lib/property-changes.mjs`, new `scripts/lib/update/hooks.mjs`.

**Open gaps**: Guard thresholds per source beyond the two that exist.

## migrate-light-sources — Move the single-request and paged map-service sources onto the updater

**Goal**: Prove the updater on the simplest sources and delete their bespoke loops: city parks, trails and streams; county right-of-way, centrelines and tax records; TIGERweb roads and rail; neighborhoods and areas.

**Acceptance**:
- Each of these sources is a registry entry of kind `document`, `paged` or `counted-paged` and is fetched only through the engine.
- For each, a capture through the updater from a recording of today's responses is byte-identical to the file its old script pinned, or the difference is explained field by field.
- The old capture scripts for these sources are reduced to aliases or removed, and the asset tests pass unchanged.

**Touches**: `scripts/capture-openspace.mjs`, `capture-tax-forfeit.mjs`, `capture-lines.mjs`, `capture-neighborhoods.mjs`, `capture-areas.mjs`, `capture-ways.mjs` (city layers only), their libs and tests.

**Open gaps**: none

## migrate-portal-sources — Move the city portal sources onto the updater

**Goal**: Put the city licence and permit portal behind one declared host with one pace and one stop rule, because three captures now talk to it separately: the rental roster, inspections and demolition permits (and liquor licences if issue #57 finds them there).

**Acceptance**:
- One host entry carries the tenant headers, the minimum interval and the budget; the three sources are registry entries of kind `counted-paged` and `keyword-fanout`.
- The quirks found so far are plan rules with tests: the server ignores type filters, so filtering happens after reading; a keyword search is the only filter on two modules; totals must equal the count of unique case ids before anything is pinned.
- A change in the portal's response shape or version stops the source with a named reason and leaves the cache as it was.

**Touches**: `scripts/capture-rental-licences.mjs`, `capture-inspections.mjs`, `capture-demolition-permits.mjs`, `scripts/lib/city-capture.mjs`, `city-records.mjs`, `rental-roster.mjs`.

**Open gaps**: The keyword list for inspections is a judgement; inspection types that carry none of the keywords are not captured.

## migrate-heavy-sources — Move the heavy sources onto the updater

**Goal**: Give the long and large captures the same resume and reporting as the small ones: the county lots (35 pages, 55 megabytes), OpenStreetMap through Overpass, Overture buildings through a query engine, and the tile, imagery and lidar downloads.

**Acceptance**:
- County lots run as `counted-paged` with resume: a run interrupted at page 20 finishes with 15 more requests.
- Overpass sources are one kind with the reducing query rules (`out geom`, never meta), a long timeout and a single retry after a busy answer.
- The Overture capture runs its query engine as one staged batch with its output hash journalled, and a failed run leaves no partial cache.
- Tile and imagery sources are `tiles` plans: each tile is a batch, a resumed run fetches only missing tiles, and the mosaic is assembled from staged tiles with a recorded hash per tile.
- Each heavy source has a declared budget and an estimated duration that `--plan` prints.

**Touches**: `scripts/capture-parcels.mjs`, `capture-ways.mjs`, `capture-airports.mjs`, `capture-buildings.mjs`, `build-terrain.mjs`, `build-imagery.mjs`, `build-canopy.mjs`, their libs.

**Open gaps**: The lidar canopy capture uses an external point-cloud tool and reads a remote index with an unguarded parse (an open gap in the seams manifest). Whether to keep it manual-only is undecided.

## now-data-through-registry — Drive the live browser feeds from the same registry

**Goal**: Make the live feeds obey the same declarations as everything else. The browser must stay a static page that reads feeds itself, so the registry is compiled into its configuration instead of the browser calling the updater.

**Acceptance**:
- Each live feed is a registry entry of kind `browser-live` with its address pattern, schema, cadence, timeout, and request budget (the Open-Meteo point budget of `src/ui/refresh.ts` becomes registry data).
- The browser's refresh timing and budgets are read from a generated module, and a test fails when the generated module is stale against the registry.
- `update --class now --instant <time>` runs a health pass from a script: one request per feed, parsed with the same schema, reporting status, record counts and refused records. It pins nothing unless asked to refresh the test fixtures, which then go through assembly like any other source.
- The station inventory is a `weekly` source in the registry with its guard, replacing its own script path.
- The final snapshot rules of `loadSnapshot` are unchanged and their tests pass untouched.

**Touches**: `src/ui/refresh.ts`, `src/data/sources/*.ts`, `src/data/http.ts`, `scripts/capture-fixtures.mjs`, `scripts/capture-inventory.mjs`.

**Open gaps**: Whether the health pass should run on a schedule and publish a small status file the page can show.

## scheduled-update-workflow — One scheduled workflow for every cadence

**Goal**: Replace the separate inventory workflow and the deploy's own refresh step with one scheduled workflow that runs the updater for each cadence, keeps the cache between runs, commits what is meant to be committed and deploys.

**Acceptance**:
- One workflow has a schedule per cadence class and a manual trigger with the updater's flags as inputs. The date comes from the workflow shell.
- Cache-class outputs and their manifests persist between runs through the workflow cache; committed-class outputs are committed by explicit path with the report's summary as the message, only when a guard accepted the change.
- A stopped or failed source never blocks the deploy: the site is built from the last good data and the summary names the source.
- A text test of the workflow asserts: no `continue-on-error`, explicit-path staging only, `--date` passed, the refresh before the build, and the cache paths.
- The inventory workflow and the refresh step in the Pages workflow are removed in the same change.

**Touches**: `.github/workflows/pages.yml`, `.github/workflows/inventory.yml`, a new `.github/workflows/update.yml`, their tests.

**Open gaps**: Whether committed-class changes go straight to `main` or through a pull request.

## datasets-index-from-registry — Generate and check the dataset index from the registry

**Goal**: Stop hand-keeping the facts the registry now owns. The index the Duluth data agent reads must not drift from the code.

**Acceptance**:
- The publisher, source, access, count, fields kept, freshness, terms and repository lines of each block in `docs/datasets.md` are generated from the registry and the manifests; the hand-written lines (what it is for, field notes, limits) live beside the registry entry.
- A check command and a test fail when the committed index is stale.
- The README's source tables are generated or checked the same way.

**Touches**: `docs/datasets.md`, `README.md`, new generator under `scripts/`.

**Open gaps**: none

## retire-old-entry-points — Retire the superseded scripts and workflows

**Goal**: Leave one way to do each thing, so the next person does not find two.

**Acceptance**:
- No capture script contains its own paging or retry loop; `grep` for the old loop helpers finds none outside the engine.
- `CLAUDE.md`, the seams manifest and the schema registry describe the updater and are regenerated.
- `npm run` lists `update` and the aliases only.

**Touches**: `scripts/capture-*.mjs`, `CLAUDE.md`, `docs/contract-seams.*`, `docs/schema-registry.*`, `package.json`.

**Open gaps**: none

## operator-ergonomics — Explain, estimate and status commands

**Goal**: Make the updater easy to trust before it runs and easy to read after.

**Acceptance**:
- `update --explain <key>` prints a source's declaration, its last capture, its freshness, its plan size and its guards.
- `update --plan` prints, per due source, the request count, an estimated byte size from the last capture and an estimated duration from the pacing rule.
- `update --status` prints one line per source: fresh until, or due since.

**Touches**: `scripts/update.mjs`, `scripts/lib/update/report.mjs`.

**Open gaps**: none

## Non-goals

- No server, queue service or database. The updater is scripts and files, run by hand or by a scheduled workflow.
- The browser does not call the updater. Live feeds stay direct browser reads; only their configuration comes from the registry.
- No new data sources. Liquor licences (issue #57) and any other new source arrive as registry entries after this lands.
- No change to what any bake computes. Outputs stay byte-identical through the migration.
- No parallel fetching across pages of one host, and no attempt to get around a publisher's limits.
- No accounts, keys or paid services.
- Publishing policy for owner-bearing records is not decided here; this spec keeps them a cache outside git.
