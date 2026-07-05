<div align="center">
  <img src="assets/feather.png" alt="plak" width="128" height="128">

  <h1>plak</h1>

  <p><strong>Token profiler for AI coding agents.</strong></p>

  <p>
    <a href="https://www.npmjs.com/package/plak-ai"><img src="https://img.shields.io/npm/v/plak-ai.svg" alt="npm version"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="license"></a>
    <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg" alt="node version"></a>
  </p>

  <p>
    <a href="#why">Why</a> •
    <a href="#what-you-get">What you get</a> •
    <a href="#usage">Usage</a> •
    <a href="#how-it-works">How it works</a>
  </p>
</div>

<br>

plak reads the session logs your coding agent already writes (Claude Code and Codex CLI), attributes every token to its source, prices the session with cache-aware math, flags waste patterns, and tells you which tool fixes each one.

```bash
npx plak-ai
```

No config, no proxy, no API key. plak only reads local logs (`~/.claude/projects`, `~/.codex/sessions`) and never sends anything anywhere.

<div align="center">
  <img src=".github/dashboard.png" alt="plak dashboard" width="800">
  <p><sub>Screenshots show plak's demo dataset (<code>scripts/make-demo.mjs</code>), not anyone's real logs.</sub></p>
</div>

## Why

Token-saving tools exist for every waste class: [RTK](https://github.com/rtk-ai/rtk) compresses shell output, [Headroom](https://github.com/chopratejas/headroom) compresses multi-source context, [CodeGraph](https://github.com/colbymchenry/codegraph) replaces read+grep rounds, [Ponytail](https://github.com/DietrichGebert/ponytail) shrinks diffs, [Caveman](https://github.com/JuliusBrussee/caveman) shortens replies. Each one reports its own savings with its own method.

None of them answer the question you have to answer first: where does *my* agent waste tokens? plak answers it from your real usage data, then points you at the right tool.

## What you get

```
🪶 plak - 33e896e5 · my-project · claude-fable-5

Bill  $26.10  (58 API calls, 31 tool calls)
  input 56.3k · cache read 5.83M · cache write 828.1k · output 62.9k
  cache hit rate 87% of input · caching saved ~$44.17 this scope

Where context tokens came from
  Writes & edits       ████████████░░░░░░░░░░░░    8.3k   51% · 11 calls
  Shell output         ██████████░░░░░░░░░░░░░░    6.6k   40% · 18 calls
  Agent prose          ██░░░░░░░░░░░░░░░░░░░░░░    1.1k    7%

Waste findings
  ● Prompt cache busts ~354.8k tok
    1 turn(s) where cache reads collapsed: the prefix changed and previously
    cached tokens were re-billed at full/write price.

Prescriptions
  RTK  ✓ installed
    Shell output is 44% of tool tokens.
  Ponytail  → https://github.com/DietrichGebert/ponytail
    Writes & edits are 55% of tool tokens: the agent may be over-building.
```

**Attribution.** Tokens grouped by source: file reads, shell output, search, writes and edits, MCP tools, subagents, web, agent prose. Cost computed per model with real cache economics (cache read 0.1x, cache write 1.25x for 5-minute TTL and 2x for 1-hour TTL), not a flat rate.

**Waste detectors.** Oversized tool results, files read twice, grep loops, identical commands re-run, failed tool calls, and prompt cache busts (the turn where your cached prefix broke and the bill jumped).

**Prescriptions.** Each waste class maps to the tool that fixes it, with the tool's own benchmark numbers and a check for whether you already installed it.

**Dashboard.** `plak dash` serves a local page with the same report, toggleable between the latest session and all sessions (`?scope=all` deep-links it).

<div align="center">
  <img src=".github/dashboard-findings.png" alt="plak waste findings" width="800">
</div>

**Doctor.** `plak doctor` shows the state of your token-saving stack and cross-references it with what your latest scan prescribed.

## Usage

```
plak                    profile the latest session
plak scan --all         profile every session
plak scan --days 7      profile the last week
plak scan --here        profile the current directory's project
plak scan --session ID  profile one session
plak scan --json        raw JSON for scripting
plak sessions           list recent sessions
plak dash               dashboard at localhost:4141
plak doctor             check the token-saving stack
```

## How it works

Claude Code logs every session as JSONL under `~/.claude/projects`; Codex CLI logs rollouts under `~/.codex/sessions`. Each turn carries the real usage the API returned: input tokens, cache reads, cache writes, output tokens (Codex also reports reasoning tokens). Tool calls and their results carry the actual content. plak joins calls to results, sizes them, and rolls everything up across both agents.

Two kinds of numbers appear in reports:

- **Billed tokens and cost** come from the `usage` fields the API returned. These are real.
- **Category and finding tokens** are estimated from content sizes (chars/4). They tell you where context came from, not what you were billed.

Savings figures in prescriptions are each tool's published benchmarks. Install the tool, keep working, run plak again, and compare your own before and after.

## Scope

plak reads Claude Code and Codex CLI logs today. Profiling works with any setup: no tools installed, all five installed, or tools plak has never heard of (MCP servers show up by name in the MCP category). Prescriptions currently cover RTK, Headroom, CodeGraph, Ponytail, and Caveman. Parsers are one file per agent (`src/parse.ts`, `src/codex.ts`); adapters for other agents (Cursor, opencode, Gemini CLI) are welcome.

Codex costs are API-equivalent estimates: if you're on a ChatGPT plan there's no per-token bill, so read them as "what this usage would cost at API rates."

Written in TypeScript, ships compiled JS. Zero runtime dependencies. Node 18+.

## License

MIT
