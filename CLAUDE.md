# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static single page: a three.js 3D elevation map of Duluth, MN with live temperature readings. The browser reads every feed itself; there is no server and no key. The repository is public. A push to `main` runs `.github/workflows/pages.yml` (`npm ci`, lint, format check, `npm test`, restore the property cache, `npm run build`, deploy to GitHub Pages), so a push to `main` is a production deploy. The deploy fetches nothing: `.github/workflows/update.yml` runs every day, refreshes into the cache the property records that are past their 7 days, fetches the station inventory once it is past its 7 days and commits it, and starts the deploy when something changed.

The maintainer's standard for drawn features: "i want visual verisimilitude not mathematical survey accuracy". A believable look beats survey precision; an estimate is fine when the page labels it as one.

## Commands

```sh
npm run dev -- --port 5199 --host 127.0.0.1   # dev server; port 5173 belongs to another project on the maintainer's Mac
npm test                                      # Vitest, node environment, test/**/*.test.ts
npx vitest run test/data/merge.test.ts        # one file
npx vitest run test/data/merge.test.ts -t "front"   # one test by name
LIVE=1 npx vitest run test/data/live.smoke.test.ts  # real-network smoke run, skipped otherwise
npm run update -- --date 2026-12-01 --plan    # what is due and what it would ask: requests, bytes, least time; no request (no --plan: run it; --class weekly|quarterly|..., --only key,key)
npm run update:status -- --date 2026-12-01    # one line per source: fresh until, due since, manual, live, held, not migrated
npm run update:explain -- county-lots         # one source in plain words: host rules, first request, last capture, guard, bakes
npm run typecheck                             # tsc --noEmit
npm run lint                                  # ESLint 9, zero warnings allowed (npm run lint:fix applies the safe fixes)
npm run format                                # Prettier 3 writes the repository (npm run format:check only checks)
npm run build                                 # tsc --noEmit && vite build, to dist/
```

`npm run lint` and `npm run format:check` run in CI before the tests and skip baked data, captures, generated docs and Markdown (a script writes those, or the prose is hand-wrapped; see `.prettierignore` and `eslint.config.mjs`), and ESLint reads TypeScript through a lint-only TypeScript 5.9 in `tools/lint-typescript`, so its rules are syntactic and `tsc` stays the type checker. `tsc` is strict with `noUncheckedIndexedAccess` and `verbatimModuleSyntax` (`tsconfig.json`), so an indexed read is `T | undefined` and a type import needs `import type`.

The `capture:*` aliases (thin entry points to the updater, with their old arguments) and the `build:*` bakes are listed in `README.md` under "Run it". In dev the page exposes `window.__duluth = { scene, store }` (`src/main.ts:278`).

## Architecture

**One contract.** `src/contract.ts` holds every shape that crosses between the data layer and the map, the unit rules, and the constants (map bounds, stale, expired and suspect thresholds). Inside the contract a temperature is always °C, a wind speed m/s, a time an ISO-8601 UTC string, a coordinate WGS84 degrees. Conversion happens at display time only (`src/ui/format.ts`).

**Data layer (`src/data/`).** Each file in `sources/` reads one feed, parses the response with a Zod 4 schema (`schemas.ts`), and returns a `SourceReport`. `loadSnapshot` (`src/data/snapshot.ts:72`) never rejects: a failed feed becomes a report with status `error`, and per-source counts explain every zero. `merge.ts` joins readings into stations by `stationKey`, keeps every reading, and marks `stale` and `suspect`; `position.ts` marks default positions. The public surface is `src/data/index.ts`; `src/main.ts:4` and `src/main.ts:21` also import the outer-area loaders directly. The NWS and IEM station lists are a committed capture (`src/data/inventory.json`), not a live lookup.

**UI (`src/ui/`).** No framework. `store.ts` is a small observable store and `state.ts` defines `AppState`. Each panel is a `bindX(store)` function that subscribes and rebuilds its DOM with `el()` from `dom.ts`. `src/main.ts` wires the loaders, the store, the scene and the refresh timers (`src/ui/refresh.ts`).

**Scene (`src/scene/`).** `MapScene` (`mapScene.ts`) owns the renderer, the camera and every layer.
- World units are km: x east, z south, y up. `terrainGroup` is scaled in y by the vertical exaggeration (1 to 10, default 5). Man-made heights use `structureExaggeration` (`src/scene/structures.ts:11`), so buildings do not stretch as far as hills.
- Rendering is on demand: a change calls `requestRender()`. The ticker (`src/scene/animation.ts:42`) runs only while an animated layer is active.
- Each instanced layer is one draw call with a custom shader. A layer's shader carries a `*_SHADER_MARKER` string so a compile failure is routed to that layer's status line instead of blanking the map.
- Tests run in node with no DOM and no WebGL. Rules and maths live in pure sibling files (`poleLayout.ts`, `flagLod.ts`, `hoodEstimate.ts`, `tempField.ts`, ...) and the three.js file only draws. Keep that split when adding a rule.

**Data updater.** Every source is declared once, in `scripts/lib/update/registry.mjs` (publisher, kind, cadence, request, strict schema, outputs, manifest, bakes; each host's pace, budget and retry rule in `hosts.mjs`). `npm run update -- --date D [--class …|--only …] [--plan]` (`scripts/update.mjs`) decides what is due, fetches through one engine (pacing, stop rules, a resumable journal), pins all or nothing with a `duluth-updater-inputs` manifest, and re-bakes what depends on it; `--status` and `--explain <key>` only read. A new source of an existing kind is a registry entry plus a strict schema plus a recording test, never a new fetch loop. Before writing a capture, run the bulk-route probe (`.claude/agents.json`, function `bulk-route-probe`) and record its result in the entry's `bulkRoute` (route found, decision, reason; `--explain` and the dataset index show it). `scripts/capture-*.mjs` are thin entry points to it. Every source that is fetched over the network is on the engine; the two manual-only sources (`canopy-lidar`, `imagery-naip`) are still built by their own scripts. An Overpass entry with `rotate` (`ways-osm`) moves to its second server when the first server's tries fail; the others ask the first server only.

**Baked assets.** Captures pin a public source under `data/raw/` (large ones under the git-ignored `data/cache/`) with a sha256 in a `*-inputs.json` manifest. `scripts/build-*.mjs` read only pinned inputs and write `public/terrain/*`. The page loads those files through `src/scene/*Data.ts` (and `terrain.ts`, `trees.ts`, `photo.ts`, `forest.ts`), each with its own Zod parse. `test/*-bake.test.ts` and `test/*-asset.test.ts` check the committed outputs. Shared script code is in `scripts/lib/*.mjs` with `.d.mts` types so tests import it. Area precedence (which area owns a point) is defined once, in `KIND_PRECEDENCE` (`scripts/build-neighborhoods.mjs:89`).

**Property layer (`src/property/`).** `contract.ts` declares the baked lot table, the sidecar and the change file once; `scripts/build-property.mjs` validates what it writes with those schemas and the page parses with the same ones. The bake joins county lots, the city's rental licences, inspections and demolition permits and the county's tax records on the county lot number, groups owners by taxpayer mailing address, sets one status per lot (`scripts/lib/property-status.mjs`) and compares each new table with the last one (`scripts/lib/property-changes.mjs`). Buildings join to lots by position. The layer loads lazily when its switch goes on, and while it is on the scene hides flags, labels and trees (`MapScene.setPropertyFocus`). The extra line and polygon layers (streets, paths, trails, streams, parks, paper lanes) are baked to `public/property/` and drawn by `src/scene/extraLineLayer.ts` and `src/scene/openSpace.ts`.

**Generated documents.** `docs/contract-seams.*` and `docs/schema-registry.*` are generated (`node scripts/build-contract-seams.mjs`, `node scripts/build-schema-registry.mjs`); tests fail when they are stale, so regenerate after editing a file they cite. A new exported Zod schema needs the three TSDoc tags (`@displayName`, `@strategicPurpose`, `@tacticalObjective`).

## Rules specific to this repository

Agent choices for this project: `.claude/agents.json` (router-enforced; re-run /project-agents when the stack changes).

- **No hand-edited data.** A file under `data/raw/` or `public/terrain/` changes only by re-running its script. A bake reads no clock and no random source; a capture takes `--date YYYY-MM-DD`. A file under `data/authored/` is never edited: a change is a new version file.
- **Script headers.** A script that changes data carries the `@manipulation` header (in, out, effect) used by the existing scripts; a throwaway probe carries a `@pocTriage:` line. A write hook on the maintainer's machine blocks a script without one.
- **Captures stay minimal, because the repository is public.** Request only the fields the bake reads and make the raw-response schema strict, so an unexpected attribute fails the capture. Commit no email address, account name, editor field (`created_user`, `last_edited_user`) or OpenStreetMap `meta` (user, uid, changeset, timestamp); for Overpass use `out geom;` or `out tags geom;`, never `out meta`. Outside requests send the User-Agent in `scripts/lib/capture.mjs:7`.
- **Property records are never committed.** County lot records and city licence, inspection and permit records carry owner names. They live only in git-ignored paths (`data/cache/` and `parcels.json`, `parcels-table.json`, `building-parcels.bin`, `changes.json` under `public/property/`), built by `npm run refresh:property` locally and by the daily update workflow (`.github/workflows/update.yml`), which keeps them in the Actions cache the deploy restores, and refreshed from the source after 7 days (`scripts/lib/cache-policy.mjs`). Never `git add -f` them, never copy a party name into a tracked file or a test, and count over distinct lot numbers (one lot can have several rows). `docs/datasets.md` is the index of every dataset and its join keys.
- **Docs and comments** say "the maintainer", never the owner's name, and never cite a scratch path. `docs/public/` is written for a lay reader and each file carries a `Last updated` line.
- **Tests: assert once per loop.** Never call `expect` once per item in a large loop (per vertex, per pixel, per tree). It passes locally and times out in the Pages build. Count the offenders in the loop and assert once after it.
- **The device position stays in memory.** The "My location" position is never sent, stored, logged or put in a URL (`src/ui/locate.ts`).
- **Model numbers are labelled.** Anything from Open-Meteo, an area estimate (`~`) or the continuous field is shown as an estimate, never as a measurement.
- **The live timers, timeout and point budget come from the registry.** `src/data/liveConfig.generated.ts` is written by `npm run build:live-config` from `scripts/lib/update/registry-live.mjs`; never edit it, change the registry and regenerate (`npm run check:live-config` and `test/live-config.test.ts` fail when it is stale). The page never imports the registry. `node scripts/update.mjs --date D --class now --instant T` is the health pass over the live feeds.
