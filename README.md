<div align="center">
  <img src="https://raw.githubusercontent.com/gomzkov/plak/main/assets/feather.png" alt="Plak" width="128" height="128">

  <h1>plak</h1>

  <p><strong>See what fills your coding agent's context.</strong></p>

  <p>
    <a href="https://github.com/gomzkov/plak/actions/workflows/ci.yml"><img src="https://github.com/gomzkov/plak/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="https://www.npmjs.com/package/plak-ai"><img src="https://img.shields.io/npm/v/plak-ai.svg" alt="npm version"></a>
    <a href="https://www.npmjs.com/package/plak-ai"><img src="https://img.shields.io/npm/dm/plak-ai.svg" alt="npm downloads"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  </p>
</div>

Plak turns Claude Code and Codex session logs into a local context profile: recorded API usage, API-equivalent cost, rough content contributors, patterns worth reviewing, and up to three concrete next steps.

```bash
npx plak-ai
```

No config. No API key. No proxy. Plak reads `~/.claude/projects` and `~/.codex/sessions`; it sends nothing anywhere.

<div align="center">
  <img src="https://raw.githubusercontent.com/gomzkov/plak/main/.github/dashboard.png" alt="Plak local dashboard" width="900">
  <p><sub>Generated from the synthetic dataset in <code>scripts/make-demo.mjs</code>.</sub></p>
</div>

## What it shows

- Recorded input, cache reads, cache writes, and output from provider usage fields
- Standard API list-price equivalent, with unknown models left unpriced instead of guessed
- Relative size of tool results, reads, search, edits, web, MCP, orchestration, and agent output
- Identical re-reads, large results, search loops, repeated commands, failed calls, and sharp cache-reuse drops
- Three prioritized actions, with an optional helper tool only when it fits the signal

`plak dash` opens the same report as a local dashboard.

## Read the numbers correctly

Plak keeps exact usage and rough attribution separate:

- **Usage** comes from the session log's provider-reported fields.
- **Cost** is the standard API list-price equivalent, not a subscription charge or invoice. Prices were verified on 2026-07-24 against [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) and [OpenAI](https://developers.openai.com/api/docs/models/compare). Regional, priority, fast, enterprise, and plan-specific pricing is not inferred.
- **Recorded content** is a rough text estimate based on serialized size. Encoded image payloads are excluded. It is useful for relative comparison, not billing.
- **Signals** are diagnostics, not proof of waste. Cache drops can be normal after compaction or a task boundary.

## Usage

```text
plak                         latest Claude Code or Codex session
plak scan --days 7          last 7 days
plak scan --all             every session
plak scan --here            current project
plak scan --agent codex     only Codex logs
plak scan --session ID      one matching session
plak scan --json            JSON output
plak sessions --limit 10    recent sessions
plak dash                   dashboard at 127.0.0.1:4141
plak doctor                 relevant helper tools
```

Run `npx plak-ai --help` for the full command reference.

## Supported agents

| Agent | Log location | Cost label |
| --- | --- | --- |
| Claude Code | `~/.claude/projects` | API equivalent |
| Codex | `~/.codex/sessions` | API equivalent |

Adapters for Cursor, Gemini CLI, and other agents are welcome. Each parser is isolated in `src/`.

## Development

```bash
npm ci
npm test
npm pack --dry-run
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for parser and detector rules. The package has zero runtime dependencies and supports Node 18+.

<p align="center">
  A project by <a href="https://github.com/gomzkov">gomzkov</a> · <a href="LICENSE">MIT</a>
</p>
