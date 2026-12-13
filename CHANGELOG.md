# Changelog

All notable changes to OpenTrope will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0-alpha.2] - 2026-12-13

### Added

- **Bundled built-in skills and subagent templates in compiled release binaries**: Embedded all 14 built-in `/story-*` skills (with virtual `skill://` reference files), 7 specialized subagent templates, genre packs, references, and OpenTrope overlays into standalone `bun build --compile` binaries via `opentropeTemplatesPlugin`, with pre-release template assertions in `script/opentrope-pack.ts` and native binary skill/agent smoke tests in `.github/workflows/release.yml`.
- **Real TUI slash commands (`/opentrope-config`, `/opentrope-studio`)**: Wired `/opentrope-config` and `/opentrope-studio` into TUI slash completion and prompt execution alongside existing Command Palette (`ctrl+p`) entries to open Config Hub and Preset Studio directly.
- **Deterministic chapter auto-save for `narrative-writer` subagent**: Automatically cleans completed `narrative-writer` drafts with bound preset + character card regex scripts and `<think>` / `<thinking>` / `<UpdateVariable>` / legacy status / HTML stripping, resolves chapter number & title from the first heading line (falling back to `max + 1` in `正文/`), backs up existing drafts to `正文/.history/` before overwriting `正文/第XXX章_章名.md`, reports the saved path, Chinese prose character count, and backup path back to the parent session in `<background-result kind="subagent">`, and aligns the `narrative-writer` prompt overlay with this workflow.

### Fixed

- **CLI OpenTrope branding**: Replaced leftover user-facing `"OpenCode"` strings in CLI command handlers and update preflight messages (`upgrade`, `uninstall`, `pair`, `machine`, `default`) with `"OpenTrope"`.

## [0.1.0-alpha.1] - 2026-12-13

### Added

- **Interactive TUI Config Hub & Preset Studio (Command Palette)**: Manage JSONC-preserving gateway providers (`{env:VAR}` enforcement on project configs), live `/models` and `/v1beta/models` probing, `main` / `planner` / `logistics` slot routing with agent resolution preview, `(provider_id, model_glob)` preset bindings, 4-mode non-destructive overlays (`write` / `plan` / `tavern` / `build`), `设定/文风.md` H2 section toggles, Save as Global Default, and per-mode resets via new `/api/experimental/opentrope/config/*` routes (accessible via `ctrl+p` Command Palette in `alpha.1`; `/opentrope-config` and `/opentrope-studio` slash commands added in `alpha.2`).
- **TUI English default & Simplified Chinese localization (`locale`: `en` | `zh`)**: Replaced mixed CJK/English TUI chrome with pure English defaults (`Settings -> Language` switches all story panels and OpenTrope dialogs live while mirroring global `opentrope.locale`).
- **2-level subagent lineage & Build preset setting (`opentrope.build_preset`)**: `/story-*` workflows and creative modes propagate preset eligibility two subagent hops cleanly while engineering `build` mode isolates style presets (`off` by default; configurable `off` / `light` / `full`).
- **OpenCode Go integration & upstream ports**: Supported official OpenCode Go API key and opt-in OAuth behind `opentrope.experimental.subscription_logins`, plus curated upstream stability/session fixes and static JSON schema generation (`https://opentrope.com/schema/opentrope.json`).

### Changed

- **Provider compliance**: Removed proprietary upstream `google-ai-plan`, stripped free upstream hosted `opencode` / `opencode-zen` models, stamped `OpenTrope` client identity headers safely, and moved Chinese provider aliases out of core gateway template names into localized TUI display helpers.

## [0.1.0-alpha.0] - 2026-12-13

Initial public alpha release of OpenTrope (`AGPL-3.0-only`), an open-source AI writing and interactive-roleplay agent built on the OpenCode runtime foundation.

### Added

- **Core workspace architecture**: Bootstrapped the unified `AGPL-3.0-only` monorepo with four OpenTrope packages (`@opentrope/tavern-compat`, `@opentrope/story-state`, `@opentrope/story-core`, `@opentrope/tui-story`) and upstream attributions in `NOTICE` for OpenCode (MIT), oh-story-claudecode (MIT), and SillyTavern (AGPL-3.0).
- **SillyTavern compatibility (`@opentrope/tavern-compat`)**: CCv2/CCv3 PNG and JSON character card codec with `data.extensions.opentrope` preservation, World Info / Lorebook trigger and recursion engine, Chat Completion Preset PromptManager, Regex script engine, macro parser, and an offline QuickJS (WASM) sandbox for card EJS logic.
- **Narrative state engine library (`@opentrope/story-state`)**: Clean-room MVU dynamic variable tree (`[initvar]` and RFC 6902 JSON Patch updates), copy-on-write snapshot DAG with branchable playthroughs, dual-track variable settlement, layered story summaries, and semantic `{{xbgetvar::...}}` variable bridging (exposed via HTTP/TUI workspace tools and library APIs; automatic live chat turn MVU/summary updates are not yet wired into interactive sessions).
- **Writing orchestration & workflows (`@opentrope/story-core`)**: Three primary modes (`plan` with read-only manuscript protection, `write` with host file-tool stripping and preset sampling control on creative turns — with automatic chapter saving landing in `alpha.2` — and `tavern` for copy-on-write roleplay rehearsal), concurrent `(provider_id, model_glob)` preset routing with non-destructive per-mode overlays, built-in `/story-*` oh-story workflows and 7 specialized subagents, book analysis/card extraction, and SillyTavern `.jsonl`/`.txt` chat import (`literary_recast` and `clean_split`).
- **Custom Base URL gateway & 3-tier model slots**: Protocol adapters for `openai-compatible`, `openai-responses`, `anthropic`, and `google` endpoints with custom `baseURL`, headers, and model-ID mapping; built-in quick templates (NewAPI, OneAPI, DeepSeek, SiliconFlow, Volcengine Ark, Zhipu GLM, Bailian Coding Plan); `providerID/modelID` references; and `main` / `planner` / `logistics` routing slots.
- **CLI & native TUI (`opentrope` / `otr`)**: Writing subcommands (`init`, `import-card`, `import-preset`, `import-chat`, `export-card`) and native OpenTUI story panels (`@opentrope/tui-story`) wired to `/api/experimental/opentrope` HTTP and SSE state sync.
- **Runtime isolation**: Dedicated config files (`opentrope.json` / `opentrope.jsonc`, `.opentrope/`) and isolated XDG paths (`~/.config/opentrope`, `~/.local/share/opentrope`, `~/.cache/opentrope`, `~/.local/state/opentrope`, overridable via `OPENTROPE_*_DIR`), with upstream vendor-locked auth endpoints removed and upstream auto-updates disabled.
- **Packaging & CI/release pipelines**: Cross-platform npm distribution (`opentrope` and `@opentrope/cli-*` platform packages for macOS arm64/x64, Linux x64/arm64, and Windows x64), local pack dry-run verification, GitHub Actions CI, and npm trusted-publishing release workflow.
- **Automated verification**: Unit and integration test suites across all OpenTrope packages plus a scripted mock-provider full-chain end-to-end suite (`bun run test:e2e`).

[0.1.0-alpha.2]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.1
[0.1.0-alpha.0]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.0
