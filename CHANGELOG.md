# Changelog

## 0.3.0 · 2026-07-24

- Publish under the `@gomzkov/plak` package
- Separate provider-reported usage, API-equivalent cost, and rough content estimates
- Use model-specific Anthropic and OpenAI pricing; leave unknown models unpriced
- Fix Claude cache-write double counting and Codex assistant-output duplication
- Detect only identical file re-reads and qualify uncertain cache drops
- Replace tool-first prescriptions with three prioritized actions
- Add agent filtering, reliable `--here`, strict CLI validation, and `--version`
- Improve the local dashboard, responsive layout, tests, CI, and npm provenance
