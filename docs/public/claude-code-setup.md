# The Claude Code setup behind the Duluth temperature map

**TL;DR.** The site was built with Claude Code, an AI coding assistant that works in a terminal. The assistant did not start from a blank slate. It followed a standing instruction file, was watched by small guard scripts called hooks, and handed work to specialised helper agents. This page explains each part in plain words, names the rules that mattered most for the Property layer and the data updater, and ends with how you could try the same approach.

Last updated 2026-11-30

Related pages: [What it does](what-it-does.md) · [How we built it](how-we-built-it.md) · [Back to the README](../../README.md)

## What Claude Code is

Claude Code is a program from Anthropic. You run it in a terminal, the text window where you type commands, and describe what you want in ordinary language. The assistant reads files, runs commands and writes code, and it can start helper agents. A helper agent is a second copy of the assistant that gets one narrow job and reports back.

## What a CLAUDE.md is

A `CLAUDE.md` is a plain text file of standing instructions. The assistant reads it at the start of every session, so the owner does not have to repeat the rules. The maintainer keeps a personal one for all their projects. This project has its own, at the top of the repository: the commands, a map of how the code fits together, and the rules that apply only here. A small file beside it, `.claude/agents.json`, records which helper agent takes which kind of work.

The personal rules that shaped this build:

- **File an issue first.** A request is written up as a tracked task (a GitHub issue) at or before the start of work.
- **Prefer existing tools.** Use a proven library rather than a custom one.
- **Check outside data when it arrives.** A feed that fails must never look like a feed that found nothing. This is why the Sources panel reports failures.
- **Every change to data is repeatable.** A step that reshapes data is a committed script that gives the same output from the same input.
- **Hand git work to a git agent.** Git is the tool that records every version of the project.
- **Match the helper to the job.** Each helper runs on an AI model size, called a tier. Simple work goes to a cheaper tier, tricky work to a stronger one.

### The project's own rules

These four mattered most for the Property layer and the updater:

- **No hand-edited data.** A data file changes only by re-running the script that made it. A bake (a script that turns saved inputs into the files the page loads) reads no clock and no random source. A change to a file the maintainer authored is a new version file, never an edit.
- **Property records are never committed.** County and city records carry owner names, and the repository is public. They live only in a cache that git ignores, and no party name goes into a tracked file or a test.
- **One real run per source.** A source moved onto the updater only after one real fetch gave the same bytes as before, or a real change that was explained.
- **The clean-copy proof.** Before a change lands, the tests run in a fresh copy with no cache files, as the published build does.

## The hooks

A hook is a small script that Claude Code runs automatically at a set moment, such as just before the assistant uses a tool. A hook can stop an action and say why. All seven below were active in the maintainer's settings during this build.

| Hook | Why it exists |
|---|---|
| Ad-hoc data script guard | A one-off script that reshapes data is how a result nobody can reproduce enters a project. The hook refuses to create one unless it is labelled as a throwaway probe or carries a header that says what goes in, what comes out and the effect. |
| macOS shell guard | Many shell tips assume Linux and fail in confusing ways on a Mac. The hook refuses them and names the real cause. |
| Shell quoting guard | Quoting mistakes change a value without raising an error. The hook catches the common ones. |
| Polling-loop guard | A waiting loop that cannot end keeps running after its agent is gone. The hook refuses the risky kinds when they start. |
| Progress enforcer | A long-running script should report its progress. The hook blocks a long background script that does not. |
| Subagent router | The assistant can forget to pick the best helper or the right tier. The router checks every helper launch and switches a general helper to a matching specialist when one clearly fits. It announces each change. |
| Git guardian auto-commit | When work is left uncommitted at the end of a turn, this hook blocks the stop and tells the assistant to hand the commit to the git agent. |

## The agents

The project's `.claude/agents.json` names a specialist for each kind of work, and the router enforces it. Roles, not names, are listed here.

- **Implementer agents with one task each.** Each took one written brief for one numbered task, on a named branch, and wrote tests first. The project's defaults are a task implementer and a test author.
- **The git guardian.** It gates risky git actions, routes work to the right branch, runs a secret scan, and makes the commits. For the updater it also proved each landing: tests green, in a clean copy.
- **A bulk-route probe agent.** Before a capture (a script that downloads one public dataset) is written or changed, it checks whether the publisher offers a bulk route (a file download, a larger page size). The project routes this check to a feed-first scraping specialist, and the answer is recorded with the source.
- **Capture engineers.** Writing or changing a capture goes to a municipal-data or web-data specialist.
- **A civic-data expert.** It answers questions about the property, rental licence, land and street datasets from the dataset index, and cites every claim. The index is generated from the source registry, so the expert reads what the code uses.
- **Smaller specialists.** A Duluth local-knowledge expert proposed district outlines, and a writer and a reviewer produced these pages.

## The issue tracker

The project tracks its work as GitHub issues, and the numbers had reached #60 by the end of 2026-11-30. Issue #3 covered the feeds that need private keys. The maintainer closed it, and those feeds stay out. Issue #55 holds the Property layer's first build, #57 the liquor list and #58 the updater. An issue records what was decided and what was put off.

## Could you do this too?

Yes. You do not need to be a programmer to start. Install Claude Code, describe what you want in plain language, and write down the rules you want it to follow in a `CLAUDE.md` file. Add hooks and helper agents later, as you notice mistakes to prevent.

The official documentation is at https://code.claude.com/docs.

For what the finished page does, see [What it does](what-it-does.md). For the build story, see [How we built it](how-we-built-it.md).
