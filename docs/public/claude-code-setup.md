# The Claude Code setup behind the Duluth temperature map

**TL;DR.** The site was built with Claude Code, an AI coding assistant that works in a terminal. The assistant did not start from a blank slate. It followed a standing instruction file, was watched by small guard scripts called hooks, and handed work to specialised helper agents. This page explains each of those parts in plain words and ends with how you could try the same approach.

Last updated 2026-11-30

Related pages: [What it does](what-it-does.md) · [How we built it](how-we-built-it.md) · [Back to the README](../../README.md)

## What Claude Code is

Claude Code is a program from Anthropic. You run it in a terminal, which is the text window where you type commands. You describe what you want in ordinary language. The assistant then reads files, runs commands and writes code, and it can start helper agents. A helper agent is a second copy of the assistant that gets one narrow job and reports back.

## What a CLAUDE.md is

A `CLAUDE.md` is a plain text file of standing instructions. The assistant reads it at the start of every session, so the owner does not have to repeat the rules. The maintainer keeps a personal one that applies to all their projects. Since 2026-11-30 this project also has its own, at the top of the repository. It holds the commands, a map of how the code fits together, and the rules that apply only here. A small file beside it, `.claude/agents.json`, records which helper agent takes which kind of work in this project. This is the short version of the personal rules that shaped this build:

- **File an issue first.** A request is written up as a tracked task (a GitHub issue) at or before the start of work, so nothing gets lost.
- **Prefer existing tools.** Use a proven library for a common job such as checking data, rather than writing a custom one. If none fits, ask before writing your own.
- **Check outside data when it arrives.** Anything that comes from outside, such as a weather feed, is checked the moment it enters the program. A feed that fails must never look like a feed that found nothing. This is why the Sources panel reports failures.
- **Every change to data is repeatable.** A step that reshapes data is a committed script that gives the same output from the same input. Nothing is fixed by hand. This is why the terrain and station captures are scripts that take their date as an argument and do not read the clock.
- **Hand git work to a git agent.** Git is the tool that records every version of the project. A dedicated agent makes the commits, so the history stays clean.
- **Delegate to cheaper helpers when the job is well specified.** Each helper runs on an AI model size, called a tier, matched to the job. Simple work goes to a cheaper tier, and tricky work to a stronger one.
- **Write to the maintainer in plain language.** Short sentences, one point each, and terms explained.

## The hooks

A hook is a small script that Claude Code runs automatically at a set moment, such as just before the assistant uses a tool. A hook can stop an action and say why. The headers of these hook scripts explain their purpose.

All seven below are registered in the maintainer's Claude Code settings, so they were active during this build. The build record shows only one of them stopping anything: the first.

| Hook | Why it exists |
|---|---|
| Ad-hoc data script guard | A one-off script that reshapes data is how a result nobody can reproduce enters a project. The hook refuses to create such a script unless it is labelled as a throwaway probe, which also gets logged so it is not forgotten. It paused a browser-driver script in this build until it was labelled. |
| macOS shell guard | Many shell tips assume Linux. On a Mac, some of those commands fail in confusing ways. The hook refuses them and names the real cause. |
| Shell quoting guard | Quoting mistakes in shell commands change a value without raising an error. The hook catches the common ones, such as curly quote marks used where a plain quote is needed. |
| Polling-loop guard | A waiting loop that cannot end keeps running after the agent that started it is gone. The hook refuses the risky kinds when they start. |
| Progress enforcer | A long-running script should report its progress. The hook blocks a long background script that does not. |
| Subagent router | The assistant can forget to pick the best helper or the right model tier. The router checks every helper launch. It switches a general helper to a matching specialist when one clearly fits, and it fills in the model tier. It announces each change. |
| Git guardian auto-commit | When work is left uncommitted at the end of a turn, this hook blocks the stop and tells the assistant to hand the commit to the git agent. The hook itself changes nothing in git. |

## The agents

- **Two task implementers.** Each took one written brief. They built the data layer and the map side, working on separate folders and writing tests first. Their kind of agent is described as one that implements one numbered plan task, following the brief with test-driven development, then reports status.
- **The git guardian.** Described as a git safety and hygiene guardian, it gates risky git actions and routes work to the right branch. In this build it made the five commits, after a secret scan (a check for passwords or keys committed by accident) found nothing.
- **The Material Symbols icon selector.** It maps interface text to icons that are quick to recognise. Material Symbols is Google's free icon set. The few icons the page uses are built into it, so the page loads nothing from an outside icon host.
- **A writer and a reviewer for these pages.** One agent drafts these three documents. A second checks them for accuracy and plain language.

## The issue tracker

The project tracks its work as GitHub issues. Four were filed for the first build, and 53 by 2026-11-30. Issue #3 covered the feeds that need private keys. The maintainer closed it on 2026-11-30, and those feeds stay out. Issue #4 covers deferred tooling. An issue records what was decided and what was put off, so the next session can pick it up.

## Could you do this too?

Yes. You do not need to be a programmer to start. Install Claude Code, describe what you want in plain language, and write down the rules you want it to follow in a `CLAUDE.md` file. Add hooks and helper agents later, as you notice mistakes you want to prevent.

The official documentation is at https://code.claude.com/docs.

For what the finished page does, see [What it does](what-it-does.md). For the build story, see [How we built it](how-we-built-it.md).
