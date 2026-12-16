# CLAUDE.md

## Changelog

Always update `CHANGELOG.md` with the latest changes **before every commit** (including amends). Add them under `## [Unreleased]` in the matching `### Added` / `### Changed` / `### Fixed` section. The `[Unreleased]` section becomes the GitHub release body (store notes are a fixed sentence); promotion moves the shipped entries into a version section (`scripts/release-notes.py`). Keep entries short and user-facing.

The changelog is for app users, not a git log: only record changes a user would notice (features, behaviour, UI, fixes). Never add KTLO or CI entries (pipelines, build/release scripts, tooling, store assets, refactors, dependency bumps, repo housekeeping). Merge related changes into one entry rather than listing each tweak. If a commit has no user-facing change, don't add an entry.

## Translations

The app must be translated into: English (British), Portuguese (European), Portuguese (Brazilian), Chinese (Simplified), French, German, Korean and Spanish. Every user-facing string change must cover all of them. Keep technical terms in English where that makes sense. Use a professional business tone, not casual everyday language.

## Git

- `master` is the only long-lived branch; there is no `dev`.
- Changes reach `master` through a PR; a daily build (06:00 UTC) or a manual run ships to internal/alpha testers; both skip if `master` has not changed since the last build.
- Production is a manual promotion of an existing build (no rebuild, no merge to another branch).

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
