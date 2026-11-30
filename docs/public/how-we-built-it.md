# How we built the Duluth temperature map

**TL;DR.** An AI coding assistant built the first version of the site in one working session on 2026-11-28, for the project's owner (called "the maintainer" here). It tested which weather data feeds work, wrote one shared contract, and gave two helper agents (extra copies of the assistant, each with one narrow job) separate halves of the work. It checked the page in a real browser, fixed what it found, and published. At that point the repository held five commits (saved versions of the project) and 281 automated tests. Rounds on 2026-11-29 and 2026-11-30 are described near the end. Several small things went wrong; they are listed below.

Last updated 2026-11-30

Related pages: [What it does](what-it-does.md) · [The Claude Code setup behind it](claude-code-setup.md) · [Back to the README](../../README.md)

## The request

The maintainer asked for a single-page site built with three.js (a free library for drawing 3D scenes in a web page). It would show a 3D elevation map of Duluth with accurate temperature readings from public data, placed at GPS coordinates (Global Positioning System latitude and longitude). The maintainer then added three requests: publish it on GitHub Pages (GitHub's free website hosting), welcome non-government data, and host the Material Symbols icons locally.

## Scouting the feeds, one contract, two helpers

Before writing code, the assistant tested each candidate data feed (a web address that returns current readings). It asked three questions. Does the feed answer without a private key (a secret code that identifies one account)? May a browser on another website read it? How many stations does it have near Duluth?

The result is five live station feeds plus one weather-model feed. Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic need a private key. They became a decision for the maintainer (issue #3), who chose to keep them out.

The assistant then wrote one shared file, `src/contract.ts`, describing the shapes of the data. It ran two implementer agents at the same time from separate written briefs. One built the data layer, and one built the map side. Each wrote tests first: small programs that check the code, written to fail before the code that makes them pass. Together they wrote 281 tests.

## Browser review and delivery

The assistant looked at the real page in a headless browser (a browser with no window, driven by a script) and fixed four problems, such as flat terrain shading and a camera that started too close.

A git-guardian agent (a helper that handles git, the tool that records every version of the project) made five commits. It ran a secret scan first (a check for passwords or keys committed by accident) and found nothing. A GitHub Actions workflow (an automatic checklist that GitHub runs on every push) tests the code, builds the site and deploys it. It worked on the first try.

Small things went wrong: a test run killed one of the assistant's browser processes, a write-guard hook blocked a throwaway script until it was labelled (the [setup page](claude-code-setup.md) explains it), and the first look at the live site came before the readings arrived. Nothing was lost.

The assistant made these calls for the maintainer, and each can be reversed: the map area, Fahrenheit by default, dimming old readings, marking (not removing) a reading far from its neighbours (the tests are on the [what it does](what-it-does.md) page), the MIT licence, and no scraped keys.

## The 2026-11-29 round

The maintainer's requests became issues #36 to #48, all closed, in 15 commits. They added 84 named areas with temperatures on flagpoles and estimates where no station stands, the airport's runways and buildings, shading out to the map's rim, a stricter check for a lone faulty station, and a clearer card when a phone refuses to share its location. The maintainer chose the districts and the shading through the question tool.

## The 2026-11-30 round

The maintainer asked the assistant to complete work on, and close out, the open issues. First the maintainer answered four open questions: no to a "choose my place" button (#49), no to smaller flags when zoomed in (#50), yes to trees showing on a phone (#19), and feeds that need keys stay out (#3). Helper agents then worked in parallel on separate files. Each change was checked in a browser, and a git agent made one commit per change.

- **Values appear feed by feed (#9).** The page no longer waits for all five feeds. In a test with one feed delayed, the first values showed after about 1.5 seconds.
- **Model requests stay inside the provider's free daily limit (#51).** One open page asks for at most 8,488 of 10,000 points a day.
- **The station list refreshes itself (#4).** A weekly scheduled job commits a new list only if it changed and refuses one that loses over 20% of a network's stations.
- **Trees are made by the page (#22).** The 883 kB baked tree file is gone. The page places tree sprites (flat tree pictures) itself from the lidar canopy map.
- **Neighborhood colours keep the forest's relief close up (#31).** A failed neighborhood shader (a small drawing program) could be blamed on the forest layer, which then switched off. A failure now shows a plain note in the legend.
- **Smaller fixes (#51).** A faint line at the inner map's edge is gone. Four hand-drawn districts were redrawn, from outlines a Duluth local-knowledge helper agent proposed. Sky Harbor's runway sits on a drawn sand bank. A step in forest density at the north edge was evened out.
- **A data-seams map (#4).** [A drawing](../contract-seams.html) shows every place outside data enters the project and whether it is checked there. It lists 86 such crossings, 35 fully checked.

Still open on #4: a schema registry, and ESLint and Prettier (a code checker and formatter).

**What went wrong.** The browser checks reloaded the page so often that the model provider rate-limited the network for the day, so the outer-area estimates were checked with a stand-in. Also, the first push of the round failed its automatic checks, because a new report read a file that exists only on the maintainer's computer. Nothing was published from that push, and the fix went out in the next one.

The last full test run passed 1,504 tests, with 2 skipped.

## Honest trade-offs

- **The station lists refresh weekly,** and a change that looks like an outage is refused.
- **There is no server in between.** A feed that is down shows as failed.
- **Some numbers are models,** not thermometer readings: the click-anywhere number, the Model layer, the area estimates and the shading outside the areas.
- **Some tooling is deferred.** Issue #4 still holds two items: the schema registry, and the linter and formatter.
- **Phone speed is unmeasured.** Only the trees were confirmed on a real phone.

Next: [What it does](what-it-does.md) and [The Claude Code setup behind it](claude-code-setup.md).
