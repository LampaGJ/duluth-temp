# How we built the Duluth temperature map

**TL;DR.** The first version of the site was built in one working session on 2026-11-28 by an AI coding assistant, working for the project's owner (called "the maintainer" here). The assistant first tested which weather data feeds actually work, then wrote one shared contract, then handed two helper agents (extra copies of the assistant, each given one narrow job) separate halves of the work. It checked the finished page in a real browser, fixed what it found, and published the site. The repository held five commits (saved versions of the project) before these pages were added, and 281 automated tests. A second round on 2026-11-29 is described near the end. Several small things went wrong along the way; they are listed below.

Last updated 2026-11-30

Related pages: [What it does](what-it-does.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## The request

The maintainer asked for one thing: a single-page site built with three.js (a free library for drawing 3D scenes in a web page) showing a 3D elevation map of Duluth, with accurate temperature readings from any public data, placed at GPS coordinates (Global Positioning System latitude and longitude).

Midway, the maintainer added three requests: publish it as a public GitHub repository served by GitHub Pages (GitHub's free website hosting), welcome non-government public data if it improves coverage, and host the Material Symbols icons locally.

## Step 1: scout the feeds before writing code

Before writing any code, the assistant tested each candidate data feed (a web address that returns current readings) from the command line. It wanted three answers:

1. Does the feed answer without a private key (a secret code that identifies one account)?
2. Does it let a browser on another website read it (cross-origin access)? Without that, a static page cannot use it.
3. How many stations does it really have near Duluth?

What it found:

- The National Weather Service listed 28 stations in the area, and the Iowa Environmental Mesonet about 20.
- The Ambient Weather Network, a group of backyard stations, listed 148 devices; about 105 were fresh.
- The harbor gauge of the National Oceanic and Atmospheric Administration (NOAA) and one river site of the United States Geological Survey also answered.
- Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic refused requests without a private key. They were left out and written up as a decision for the maintainer (issue #3), who later chose to keep them out.
- Two feeds had zero sensors in the area, and others did not allow browser access. All were dropped.

The result is five live station feeds plus one weather-model feed.

## Step 2: one contract, two helpers

The assistant wrote one shared file, `src/contract.ts`. It describes the shapes of the data: a reading, a station, and a snapshot of everything. Temperatures are always Celsius inside it, and times use one standard format. Conversion happens only on screen.

Then it gave two implementer agents separate written briefs and ran them at the same time:

- One built the **data layer**: reading each feed, checking it, and merging readings into stations.
- One built the **map side**: the terrain, the 3D scene, and the panels.

Each owned its own folders. Both wrote tests first: small programs that check the code, written to fail before the code that makes them pass.

They reported 181 tests on the data side and 98 on the map side: 279 together, and 281 after the icons change. A live check returned 129 merged stations.

## Step 3: the terrain

A script prepares the terrain once, ahead of time, from public elevation tiles (map squares that store ground height) and saves the result as files that ship with the site. The first run used a finer zoom level (how closely the map tiles look at the ground) and came to about 3.5 megabytes, over the brief's cap of 3. The assistant reran it one zoom level coarser. The result is 875 by 745 pixels and under 1 megabyte. The cost is detail: one pixel covers about 50 metres.

## Step 4: review in a real browser

The assistant then looked at the real page in a headless browser (a browser with no window, driven by a script). The review found and fixed four problems: flat terrain shading, a camera that started too close, an overlapping legend label, and an open Sources panel that squeezed the detail card. The map helper's own check had already caught a detail card that printed "nullnull" for a missing value.

## What went wrong

- **A browser collision.** The map helper's test run attached to the assistant's browser and killed one of its helper processes. Nothing was lost.
- **A guard blocked a script.** A write-guard hook (a small script that runs before the assistant writes a file) blocked a throwaway script until it was labelled as a probe. The [setup page](claude-code-setup.md) explains it.
- **A check ran too early.** The first look at the live site came before the readings arrived.

## Decisions made for the maintainer

The assistant made these calls for the maintainer, and each can be reversed.

- The map area and its bounds.
- Fahrenheit by default, with a Celsius toggle.
- Readings older than 90 minutes are dimmed. Readings older than 24 hours are left out.
- A reading more than 10 degrees Celsius from the median (middle value) of its neighbours is marked, not removed. So is one more than 5 degrees away when fewer than two neighbours read within 3 degrees of it. The page needs at least three neighbours within 10 kilometres to compare.
- The MIT licence, a short licence that lets others reuse the code.
- No scraped keys: the page uses no access key taken from another site.

## Delivery

A git-guardian agent, a helper that handles git (the tool that records every version of the project), made the commits: four for the first build, then one for the icons. It ran a secret scan first (a check for passwords or keys committed by accident) and found nothing, then pushed to the public repository. A GitHub Actions workflow (an automatic checklist that GitHub runs on every push) tests the code, builds the site and deploys it. It worked on the first try.

The first build was tracked in four GitHub issues (tracked tasks on the project's GitHub page). Issue #3 held the decision on feeds that need keys. The maintainer closed it on 2026-11-30: those feeds stay out.

## The 2026-11-29 round

The maintainer's requests became issues #36 to #48, thirteen in all, every one closed. They added:

- 84 named areas in place of the 31 city neighborhoods (#38, #40, #43), each with its temperature above a flagpole (#37), an estimate where no station stands inside (#44), a wind fallback (#42) and pole heights that clear neighbouring flags and hills (#41, #46);
- the airport's runways and buildings (#39);
- a survey of readings beyond the map (#45), then shading out to the rim (#47);
- a stricter check for a lone faulty station (#48), after one wrong reading pulled a nearby estimate;
- a clearer card when a phone refuses to share its location (#36). The cause was the phone's own location switch, which the maintainer found off.

The maintainer chose the districts (#43) and the continuous shading (#45) through the question tool. The round took 15 commits before this page was updated. The last full test run passed 1,431 tests, with 2 skipped.

## Honest trade-offs

- **Two station lists are a snapshot.** The National Weather Service and Iowa Environmental Mesonet lists were captured and committed as a file, so new stations there need a fresh capture.
- **There is no server in between.** A feed that is down shows as failed.
- **Some numbers are models.** The click-anywhere number, the optional model layer, the area estimates and the shading outside the areas are not thermometer readings.
- **Some tooling is deferred.** A planned registry of data schemas (written descriptions of each data shape) waits on issue #4.

Next: [What it does](what-it-does.md) and [The Claude Code setup behind it](claude-code-setup.md).
