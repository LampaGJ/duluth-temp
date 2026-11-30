# How we built the Duluth temperature map

**TL;DR.** The whole site was built in one working session on 2026-11-28 by an AI coding assistant, working for the project's owner (called "the maintainer" here). The assistant first tested which weather data feeds actually work, then wrote one shared contract, then handed two helper agents (extra copies of the assistant, each given one narrow job) separate halves of the work. It checked the finished page in a real browser, fixed what it found, and published the site. The repository held five commits (saved versions of the project) before these pages were added, and 281 automated tests. Several small things went wrong along the way; they are listed below.

Last updated 2026-11-28

Related pages: [What it does](what-it-does.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## The request

The maintainer asked for one thing: a single-page site built with three.js showing a 3D elevation map of Duluth, with accurate temperature readings from any public data, placed at GPS coordinates (Global Positioning System latitude and longitude). three.js is a free library for drawing 3D scenes in a web page.

Midway, the maintainer added three requests. Publish it as a public GitHub repository served by GitHub Pages, which is GitHub's free website hosting. Welcome non-government public data if it improves coverage. Use a Material Symbols icon-selector agent and host the icons locally.

## Step 1: scout the feeds before writing code

Before writing any code, the assistant tested each candidate data feed (a web address that returns current readings) with a request from the command line. It wanted three answers:

1. Does the feed answer without a private key (a secret code that identifies one account)?
2. Does it let a browser on another website read it? This is called cross-origin access. Without it, a static page cannot use the feed.
3. How many stations does it really have near Duluth?

What it found:

- The National Weather Service listed 28 stations in the area, and the Iowa Environmental Mesonet about 20.
- The Ambient Weather Network, a group of backyard stations, listed 148 devices; about 105 were fresh.
- The harbor gauge of the National Oceanic and Atmospheric Administration (NOAA) and one river site run by the United States Geological Survey also answered.
- Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic refused requests without a private key. They were left out and written up as an open decision (issue #3).
- Two feeds, sensor.community and openSenseMap, had zero sensors in the area. Others did not allow browser access. All of these were dropped.

The result is five live station feeds plus one weather-model feed.

## Step 2: one contract, two helpers

The assistant wrote one shared file, `src/contract.ts`. It describes the shapes of the data: a reading, a station, and a snapshot of everything. Temperatures are always Celsius inside it. Times are always in one standard format. Conversion happens only when something is shown on screen.

Then it gave two implementer agents separate written briefs and ran them at the same time:

- One built the **data layer**: reading each feed, checking it, and merging readings into stations.
- One built the **map side**: the terrain, the 3D scene, and the panels.

Each owned its own folders. Both wrote tests first. Automated tests are small programs that check the code. Writing them first means writing a check that fails, then writing the code that makes it pass.

They reported 181 tests on the data side and 98 on the map side. That makes 279 together, and 281 after the icons change. A live check returned 129 merged stations.

## Step 3: the terrain

A script prepares the terrain once, ahead of time, from public elevation tiles (map squares that store ground height) and saves the result as files that ship with the site. The first run used a more detailed zoom level (how closely the map tiles look at the ground) and came to about 3.5 megabytes. The brief capped it at 3 megabytes. The assistant reran the script one zoom level less detailed. The result is 875 by 745 pixels and under 1 megabyte. The cost is detail: one pixel covers about 50 metres.

## Step 4: review in a real browser

The assistant then looked at the real page in a headless browser (a browser with no window, driven by a script). The review found and fixed four problems:

- The terrain shading looked flat.
- The camera started too close.
- A legend label overlapped another.
- An open Sources panel squeezed the detail card.

The map helper's own check had already caught a detail card that printed "nullnull" for a missing value.

## What went wrong

- **A browser collision.** The map helper's test run attached to the assistant's browser and killed one of its helper processes. Nothing was lost.
- **A guard blocked a script.** A write-guard hook (a small script that runs automatically before the assistant writes a file) blocked a throwaway browser-driver script until it was labelled as a probe. The [setup page](claude-code-setup.md) explains that hook.
- **A check ran too early.** The first look at the live site came before the readings arrived, so it was repeated.

## Decisions made for the maintainer

The assistant made these calls for the maintainer, and each can be reversed.

- The map area and its bounds.
- Fahrenheit by default, with a Celsius toggle.
- Readings older than 90 minutes are dimmed. Readings older than 24 hours are left out.
- A reading more than 10 degrees Celsius from the median (middle value) of its nearby neighbours is marked, not removed. So is a reading more than 5 degrees from it when fewer than two neighbours read within 3 degrees of it. The page needs at least three neighbours within 10 kilometres to make that comparison.
- The same station reported by two feeds becomes one pin that lists both readings.
- The MIT licence, a short licence that lets others reuse the code.
- No scraped keys: the page uses no access key taken from another site.

## Delivery

A git-guardian agent, a helper that handles git (the tool that records every version of the project), made the commits: four for the first build, then one for the icons. It ran a secret scan first, which checks for passwords or keys committed by accident, and found nothing. It pushed to the public repository. A GitHub Actions workflow, an automatic checklist that GitHub runs on every push, tests the code, builds the site and deploys it to GitHub Pages. It worked on the first try.

The work is tracked in four GitHub issues (tracked tasks on the project's GitHub page). Issue #3 is the open decision on feeds that need keys.

## Honest trade-offs

- **Two station lists are a snapshot.** The National Weather Service and Iowa Environmental Mesonet lists were captured on 2026-11-28 and committed as a file. New stations there need a fresh capture.
- **There is no server in between.** A feed that is down shows as failed.
- **Some numbers are models.** The click-anywhere number and the optional model layer come from a weather model, not from thermometers.
- **Some tooling is deferred.** A planned registry of data schemas (written descriptions of each data shape) and some extra code-checking tools wait on issue #4.

Next: [What it does](what-it-does.md) and [The Claude Code setup behind it](claude-code-setup.md).
