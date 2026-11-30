# How we built the Duluth temperature map

**TL;DR.** An AI coding assistant built the first version of the site on 2026-11-28, for the project's owner (called "the maintainer" here). It tested which weather feeds work, wrote one shared contract, and gave helper agents (extra copies of the assistant, each with one narrow job) separate parts of the work. On 2026-11-30 it added a Property layer and rebuilt every data fetch into one updater, in 58 of the repository's 118 commits (saved versions of the project). An outage that day taught a lesson. The suite now holds 179 test files and about 2,850 automated tests.

Last updated 2026-11-30

Related pages: [What it does](what-it-does.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## The request

The maintainer asked for a single-page site built with three.js (a free library for drawing 3D scenes in a web page), showing a 3D elevation map of Duluth with temperature readings from public data at GPS coordinates. The maintainer then asked to publish it on GitHub Pages (GitHub's free website hosting). The maintainer's standard for anything drawn: "i want visual verisimilitude not mathematical survey accuracy". An estimate is fine when the page labels it.

## Scouting the feeds, one contract, two helpers

Before writing code, the assistant tested each candidate data feed (a web address that returns current readings). Does it answer without a private key? May a browser on another website read it? How many stations are near Duluth? Five live station feeds and one weather-model feed passed. Five networks need a private key, and the maintainer chose to keep them out (issue #3).

The assistant then wrote one shared file, the contract (`src/contract.ts`), that says what shape each piece of data takes. It ran two implementer agents at once from separate written briefs: one for the data layer, one for the map. Each wrote tests first (small programs that check the code, written to fail before the code that passes them). They wrote 281 tests.

## Browser review and delivery

The assistant checked the real page in a headless browser (one with no window, driven by a script) and fixed four problems. A git agent (git records each saved version) made five commits after a scan found no passwords or keys in the code. A GitHub Actions workflow (an automatic checklist run on every push) tests, builds and deploys the site.

The assistant made these reversible calls for the maintainer: the map area, Fahrenheit by default, dimming old readings, marking (not removing) a reading far from its neighbours, the MIT licence, and no scraped keys.

## The 2026-11-29 round

The maintainer's requests became issues #36 to #48, all closed, in 16 commits. They added 84 named areas with temperatures on flagpoles, the airport, and a stricter check for a lone faulty station. The maintainer chose the districts and the shading by answering multiple-choice questions from the assistant.

## The 2026-11-30 round, first half

Helper agents worked in parallel on separate files. Values now appear feed by feed, and model requests stay inside the provider's free daily limit. A scheduled job refreshes the station list and refuses one that loses over 20% of a network's stations. A data map lists every place where outside data enters the project and whether it is checked there. A schema registry (one list of every data shape the project uses), ESLint and Prettier (a code checker and a formatter) were wired the same day.

## The Property layer

The Property layer began as a proof of concept (issue #55). The assistant joined the county's lot records to the city's rental licences, inspections and demolition permits and the county's tax records, on the county lot number. It then added the council's liquor list (issue #57). That list has no lot number, so each licence is placed by an address note, a place name or a council record, or listed as unplaced. A rule picks one status per lot, and a later commit made every count run over distinct lots, because one lot can have several rows. Most lots are homestead or unknown.

Two rulings shaped it. The first: the records live in a cache (where the saved copy is kept) and are fetched again after 7 days, not stored in the repository, as a courtesy to the public sources. The second: the layer was published after it was noted that the data is public already.

## The outage

On 2026-11-30, a small edit to the build's cache settings dropped the cached records. The next build had to fetch everything again. One source failed, and the site went live without property records for a short time. The fixes: one bounded repeat for a passing failure; a rule and a test that hold the cache settings to the same bytes; a refresh that keeps the previous copy of any source that fails; and a deploy that no longer fetches anything. The lesson: a build that needs the network can fail when one publisher does.

## The data updater, in three stages

The maintainer asked for one updater for every fetch. The assistant first wrote a spec (a written plan) of 18 items. Every source (39 of them: live weather feeds, weekly property records, quarterly map layers) is declared once in one registry. One engine does every fetch with a fixed pause between requests, stops when a publisher refuses, resumes an interrupted run from saved pages, and saves a new file only when it is complete. Commands say what is due, explain one source in plain words, and estimate how many requests a run will make.

It was built in three stages that day: the core, then the sources moved through it in waves, then the scheduled workflow, the dataset index and the status commands. Each source moved only after one real run gave the same bytes as before, or a real change that was explained.

**The probe.** Before a capture (a script that downloads one public dataset) is written, an agent checks whether the publisher offers a bulk route (a file, or a larger page size). The city portal is now read at pages of 1,000, so the rental list takes 9 requests instead of 17. The county's one-file download was not used because it was 26 days old. Each source records what the check found.

**The clean-copy proof.** Before any change joins the main version, the tests run in a fresh copy with no cache files, as the published build does. On 2026-11-30 it caught a test that passed on the maintainer's machine but would have failed the build.

## What went wrong

- Browser checks reloaded the page so often that the weather-model provider refused further requests for the day, so the estimates were checked with made-up sample data.
- The first push of 2026-11-30 failed its automatic checks, because a new report read a file that exists only on the maintainer's computer. Nothing was published from it.
- The outage above.

## Honest trade-offs

- **Property records are not live.** A failed refresh keeps the older copy, and the panel says when a copy is past its date.
- **Property statuses are readings.** "Condemned" and "vacant" are read from inspection results.
- **There is no server in between.** A feed that is down shows as failed.

Next: [What it does](what-it-does.md) and [the Claude Code setup](claude-code-setup.md).
