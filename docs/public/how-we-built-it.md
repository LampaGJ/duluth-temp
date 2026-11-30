# How we built the Duluth temperature map

**TL;DR.** An AI coding assistant built the first version of the site in one working session on 2026-11-28, for the project's owner (called "the maintainer" here). It tested which weather data feeds work, wrote one shared contract, and gave two helper agents (extra copies of the assistant, each with one narrow job) separate halves of the work. It checked the page in a real browser, fixed what it found, and published. At that point the repository held five commits (saved versions of the project) and 281 automated tests. Rounds on 2026-11-29 and 2026-11-30 are described near the end. Several small things went wrong; they are listed below.

Last updated 2026-11-30

Related pages: [What it does](what-it-does.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## The request

The maintainer asked for one thing: a single-page site built with three.js (a free library for drawing 3D scenes in a web page) showing a 3D elevation map of Duluth, with accurate temperature readings from public data, placed at GPS coordinates (Global Positioning System latitude and longitude).

The maintainer then added three requests: publish it on GitHub Pages (GitHub's free website hosting), welcome non-government public data, and host the Material Symbols icons locally.

## Step 1: scout the feeds before writing code

The assistant tested each candidate data feed (a web address that returns current readings) from the command line. It asked whether the feed answers without a private key (a secret code that identifies one account), whether a browser on another website may read it, and how many stations it has near Duluth.

- The National Weather Service listed 28 stations, the Iowa Environmental Mesonet about 20, and the Ambient Weather Network (backyard stations) 148 devices, about 105 fresh. A harbor gauge and one river site also answered.
- Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic refused requests without a private key. They became a decision for the maintainer (issue #3), who chose to keep them out.
- Two feeds had no sensors in the area, and others did not allow browser access. All were dropped.

The result is five live station feeds plus one weather-model feed.

## Step 2: one contract, two helpers

The assistant wrote one shared file, `src/contract.ts`, describing the shapes of the data: a reading, a station, and a snapshot of everything. Temperatures are always Celsius inside it. Conversion happens only on screen.

Then it ran two implementer agents at the same time from separate written briefs. One built the data layer (reading each feed, checking it, merging readings into stations). One built the map side (terrain, 3D scene, panels). Each owned its own folders and wrote tests first: small programs that check the code, written to fail before the code that makes them pass. They reported 181 and 98 tests, 281 after the icons change. A live check returned 129 merged stations.

## Step 3: the terrain and a browser review

A script prepares the terrain once, from public elevation tiles (map squares that store ground height), and saves files that ship with the site. The first run was about 3.5 megabytes, over the brief's cap of 3, so the assistant reran it one zoom level coarser: 875 by 745 pixels, under 1 megabyte. The cost is detail: one pixel covers about 50 metres.

The assistant then looked at the real page in a headless browser (a browser with no window, driven by a script). It fixed four problems: flat terrain shading, a camera that started too close, an overlapping legend label, and a Sources panel that squeezed the detail card.

## What went wrong

- **A browser collision.** The map helper's test run killed one of the assistant's browser helper processes. Nothing was lost.
- **A guard blocked a script** until it was labelled as a throwaway probe. The [setup page](claude-code-setup.md) explains it.
- **A check ran too early,** before the live readings arrived.

## Decisions made for the maintainer

The assistant made these calls for the maintainer, and each can be reversed: the map area and its bounds; Fahrenheit by default with a Celsius toggle; dimming readings over 90 minutes old and leaving out those over 24 hours old; marking, not removing, a reading far from its neighbours' median (middle value), with the tests on the [what it does](what-it-does.md) page; the MIT licence (a short licence that lets others reuse the code); and no scraped keys, meaning no access key taken from another site.

## Delivery

A git-guardian agent, a helper that handles git (the tool that records every version of the project), made the commits: four for the first build, then one for the icons. It ran a secret scan first (a check for passwords or keys committed by accident), found nothing, and pushed to the public repository. A GitHub Actions workflow (an automatic checklist that GitHub runs on every push) tests the code, builds the site and deploys it. It worked on the first try. The first build was tracked in four GitHub issues (tracked tasks on the project's GitHub page).

## The 2026-11-29 round

The maintainer's requests became issues #36 to #48, thirteen in all, every one closed. They added:

- 84 named areas in place of the 31 city neighborhoods (#38, #40, #43), each with a temperature above a flagpole (#37), an estimate where no station stands inside (#44), a wind fallback (#42) and clear pole heights (#41, #46);
- the airport's runways and buildings (#39), and shading out to the map's rim (#45, #47);
- a stricter check for a lone faulty station (#48);
- a clearer card when a phone refuses to share its location (#36). The cause was the phone's own location switch.

The maintainer chose the districts (#43) and the shading (#45) through the question tool. The round took 15 commits.

## The 2026-11-30 round

The maintainer asked the assistant to complete work on, and close out, the open issues. First the maintainer answered four open questions: no to a "choose my place" button (#49), no to smaller flags when zoomed in (#50), yes to trees showing on a phone (#19), and feeds that need keys stay out (#3).

Helper agents worked in parallel on separate files. Each change was checked in a browser, and a git agent made one commit per change.

- **Values appear feed by feed (#9).** The page used to wait for all five feeds. With one feed delayed in a test, the first values showed after about 1.5 seconds.
- **Model requests stay inside the provider's free daily limit (#51).** One open page now asks for at most 8,488 of the 10,000 points a day, and a counter in memory refuses a refresh past 9,000.
- **The station list refreshes itself (#4).** A weekly scheduled job commits a new list only if it changed, refuses one that loses over 20% of a network's stations, runs the tests, then starts the site deploy.
- **Trees are made by the page (#22).** The 883 kB baked tree file is gone (889,834 bytes less to download). The page places tree sprites (flat tree pictures) itself from the lidar canopy map, inside a fixed budget of 294,912.
- **Neighborhood colours keep the forest's relief close up (#31).** A bug turned up: a failed neighborhood shader (a small drawing program) could be blamed on the forest layer, which then switched off. A failure now shows a plain note in the legend.
- **Smaller fixes (#51).** A faint line at the inner map's west and north edges was a thin wall drawn without the ground's stages. Four hand-drawn districts (Goat Hill, Miller Creek, Rice's Point, Canal Park) were redrawn from outlines proposed by a Duluth local-knowledge helper agent. Sky Harbor's runway now sits on a drawn sand bank. A step in forest density along the north edge was evened out (the ratio between two lidar reads went from 0.80 to 1.00).
- **A data-seams manifest (#4).** [A drawing](../contract-seams.html) maps every place outside data enters the project and whether it is checked there. It lists 86 such crossings. 35 are fully checked, and the open gaps are ranked for later work.

Still open on #4: a schema registry, and ESLint and Prettier (a code checker and formatter).

**What went wrong.** The browser checks reloaded the page so often that the model provider rate-limited the network for the day, so the outer-area estimates were checked with a stand-in.

The last full test run passed 1,503 tests, with 2 skipped.

## Honest trade-offs

- **The station lists refresh weekly,** and a change that looks like an outage is refused.
- **There is no server in between.** A feed that is down shows as failed.
- **Some numbers are models,** not thermometer readings: the click-anywhere number, the Model layer, the area estimates and the shading outside the areas.
- **Some tooling is deferred.** Issue #4 still holds two items: the schema registry, and the linter and formatter.
- **Phone speed is unmeasured.** Only the trees were confirmed on a real phone.

Next: [What it does](what-it-does.md) and [The Claude Code setup behind it](claude-code-setup.md).
