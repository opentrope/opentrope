# Changelog

All notable changes to OpenTrope will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0-alpha.0] - 2026-12-13

Initial public alpha release of OpenTrope (`AGPL-3.0-only`), an open-source AI writing and interactive-roleplay agent built on the OpenCode runtime foundation.

### Added

- **Core workspace architecture**: Bootstrapped the unified `AGPL-3.0-only` monorepo with four OpenTrope packages (`@opentrope/tavern-compat`, `@opentrope/story-state`, `@opentrope/story-core`, `@opentrope/tui-story`) and upstream attributions in `NOTICE` for OpenCode (MIT), oh-story-claudecode (MIT), and SillyTavern (AGPL-3.0).
- **SillyTavern compatibility (`@opentrope/tavern-compat`)**: CCv2/CCv3 PNG and JSON character card codec with `data.extensions.opentrope` preservation, World Info / Lorebook trigger and recursion engine, Chat Completion Preset PromptManager, Regex script engine, macro parser, and an offline QuickJS (WASM) sandbox for card EJS logic.
- **Narrative state engine (`@opentrope/story-state`)**: Clean-room MVU dynamic variable tree (`[initvar]` and RFC 6902 JSON Patch updates), copy-on-write snapshot DAG with branchable playthroughs, dual-track variable settlement, layered story summaries, and semantic `{{xbgetvar::...}}` variable bridging.
- **Writing orchestration & workflows (`@opentrope/story-core`)**: Three primary modes (`plan` with read-only manuscript protection, `write` with Stream-to-Disk prose generation, and `tavern` for copy-on-write roleplay rehearsal), concurrent `(provider_id, model_glob)` preset routing with non-destructive per-mode overlays, built-in `/story-*` oh-story workflows and 7 specialized subagents, book analysis/card extraction, and SillyTavern `.jsonl`/`.txt` chat import (`literary_recast` and `clean_split`).
- **Custom Base URL gateway & 3-tier model slots**: Protocol adapters for `openai-compatible`, `openai-responses`, `anthropic`, and `google` endpoints with custom `baseURL`, headers, and model-ID mapping; built-in quick templates (NewAPI, OneAPI, DeepSeek, SiliconFlow, Volcengine Ark, Zhipu GLM, Bailian Coding Plan); `providerID/modelID` references; and `main` / `planner` / `logistics` routing slots.
- **CLI & native TUI (`opentrope` / `otr`)**: Writing subcommands (`init`, `import-card`, `import-preset`, `import-chat`, `export-card`) and native OpenTUI story panels (`@opentrope/tui-story`) wired to `/api/experimental/opentrope` HTTP and SSE state sync.
- **Runtime isolation**: Dedicated config files (`opentrope.json` / `opentrope.jsonc`, `.opentrope/`) and isolated XDG paths (`~/.config/opentrope`, `~/.local/share/opentrope`, `~/.cache/opentrope`, `~/.local/state/opentrope`, overridable via `OPENTROPE_*_DIR`), with upstream vendor-locked auth endpoints removed and upstream auto-updates disabled.
- **Packaging & CI/release pipelines**: Cross-platform npm distribution (`opentrope` and `@opentrope/cli-*` platform packages for macOS arm64/x64, Linux x64/arm64, and Windows x64), local pack dry-run verification, GitHub Actions CI, and npm trusted-publishing release workflow.
- **Automated verification**: Unit and integration test suites across all OpenTrope packages plus a scripted mock-provider full-chain end-to-end suite (`bun run test:e2e`).

[0.1.0-alpha.0]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.0
