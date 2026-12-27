# Changelog

All notable changes to OpenTrope will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0-beta.3] - 2026-12-27

### Fixed

- **[P0] Isolated managed service default ports from upstream OpenCode (`packages/cli/src/services/service-config.ts`)**:
  - Shifted OpenTrope's default background service port for `latest` / `dev` / `beta` / `next` channels from `0xc0de` (`49374`) to **`0xc0e0` (`49376`)** and `local` from `0xc0df` (`49375`) to **`0xc0e1` (`49377`)** (mapping automatically to `0x70e0` = `28896` and `0x70e1` = `28897` on Windows) so OpenTrope Desktop & CLI run cleanly side-by-side with upstream OpenCode (`49374` / `28894`) without startup port collisions.
- **Desktop `/hub` correctness bugs**:
  - Clearing a model slot now sends `""` instead of `undefined` so overrides actually clear on save.
  - Re-saving an official provider proxy override preserves stored secret headers instead of implicitly clearing them; added an explicit "Clear Stored Secret Headers" action.
  - Custom gateways now offer Credential Store / `{env:VAR}` / Local key strategies with client-side plaintext guarding instead of submitting raw keys.
  - Hoisted official provider Base URL normalization (`normalizeOfficialProviderBaseURL`, `BUILTIN_PROVIDER_PROTOCOLS`, `previewNormalizedProviderBaseURL`, header guards) into `@opencode/schema/opentrope-provider-url` as the single source of truth shared by `core` and Desktop, eliminating Google `/v1`, Anthropic `/messages`, and OpenAI protocol drift.
- **Upstream Anthropic streaming revert (`#76489`)**:
  - Reverted ending Anthropic replies at `message_stop` (`80575e1`), matching upstream's fix for truncated replies.

### Added

- **Desktop Unified Channel & Model Center (`/hub`, alias `/opentrope-config`) parity with TUI**:
  - Consolidated Desktop provider entry points: hid upstream Settings → Providers and redirected `/connect`, Settings → Providers, and model-picker `+` connect actions straight to `/hub`; retained Settings → Models (complementary visibility toggles); added an OpenTrope slot-precedence banner with a `/hub` shortcut on Settings → Roles.
  - Rebuilt Desktop `/hub` into the unified 3-tab architecture (**Providers**, **Model Slots**, **Preset Bindings** shared directly with `/studio` via a single component), moving general toggles plus the new **`Subscription logins (experimental)`** (`opentrope.experimental.subscription_logins`) switch into **Settings → OpenTrope**.
  - Added official sign-in / API key / OAuth account management (add, rename, switch, remove) inside `/hub`, expanded official proxy overrides across all connected & protocol-inferable built-in providers (`groq`, `mistral`, `siliconflow`, `moonshot`, etc.), added host cache invalidation (`syncHostConfig`) after every write, added searchable grouped model pickers + live session/preset preview on Model Slots, and added the **"This session only" vs "Save as `main`/`planner` slot"** composer prompt in `write`/`tavern`/`plan`.
  - Added `replaceModels?: boolean` to `UpsertConfigProviderRequest` (`config-store.ts`), probe auto-save up to 30 models in Desktop, and per-model deletion & upstream `modelID` mapping editors in both Desktop `/hub` and TUI `/hub`.
- **Desktop Visual Floor & Branch DAG Tree (`packages/gui-plugins/src/story/`)**:
  - Upgraded Story Workbench **Floors & Branches** with a **`List` | `Tree`** toggle and one-click expand to a wide dockable / full-screen panel (`/branches`).
  - Renders vertical top-to-bottom DAGs for both **`write` mode** (chapter snapshots) and **`tavern` mode** (floors + swipe alternatives) powered by enriched `BranchesStateResponse.dagNodes` and per-node `variableDiffs` (`add`/`replace`/`remove` vs parent snapshot), with Switch Branch, Fork from Here, Swipe, and two-step confirmed Roll Back & Merge into Main actions.
- **`oh-story` `34e183f` sync**:
  - Synced 10 newly upgraded long-form empirical v2.1 genre packs (`古代种田经商`, `女频年代军婚`, `女频末世天灾囤货`, `女频马甲星光`, `官场商战职场`, `幻想言情仙侠`, `快穿无限流`, `悬疑灵异`, `豪门虐恋追妻`, `都市高手修真`; 14 upgraded long-form + 22/22 short-form v2.1 packs total; upstream Dashboard excluded).
- **Curated Dec 26–27 upstream OpenCode fixes (37 commits)**:
  - Ported TUI **"Revert messages and keep file changes"** (`#76246`), Bedrock Converse / Anthropic Messages / Groq / OpenAI Chat / MiniMax `ai` fixes, background compaction interrupt handling, symlinked config file watching, MCP/Code Mode fixes, `/btw` & reasoning math rendering, and CLI readiness/secret-log hardening.

## [0.1.0-beta.2] - 2026-12-27

### Added

- **Desktop Dockable Split Chapter Markdown Editor (`packages/gui-plugins/src/story/`)**:
  - Added a wide dockable workspace editor (`region: "side"`, `840px` default width + one-click Full-Screen Focus overlay) launched by clicking any chapter (`正文/*.md`, `正文.md`) or outline (`大纲/*.md`, `小节大纲.md`) in Story Workbench or running `/edit` (`Mod+Shift+E`).
  - Manual `Ctrl/Cmd+S` save atomically writes to disk and records clean timestamped snapshots under `正文/.history/` with reversible one-click rollback; unsaved drafts persist across tab switches in session memory, while SSE + `expectedSha256` (`409 Conflict`) detection displays a non-destructive external disk-change banner (`Reload from Disk`, `Keep Draft & Overwrite`, `Disk Preview`) so concurrent `narrative-writer` Stream-to-Disk writes are never silently clobbered.
  - Live CJK + English wordcount badge, synchronized line-number gutter with severity indicators, and switchable right-hand pane for **Editable Outline Reference (`细纲` / `卷纲` / `总纲`)** and **Zero-Token Deslop & Chapter Check** (`story_ai_patterns` + `story_chapter_check` with click-to-jump line navigation and **"Send Selected Issues to Chat"** polish dispatch).
- **Desktop Visual CCv3 Character Card & World Info / Lorebook Studio (`/studio`)**:
  - Extended `/studio` with **`Character Cards`** and **`Worldbooks`** visual form editors (also opened directly when clicking `.card.json` or `.lorebook.json` in Story Workbench) backed by new `/api/experimental/opentrope/manuscript/*` and `/api/experimental/opentrope/assets/*` endpoints.
  - **CCv3 Card Editor**: visual CRUD for identity/persona, `.png` avatar upload (`<= 5 MiB`), prompts, reorderable `alternate_greetings`, card regex scripts with live test sandbox, embedded `character_book`, lossless preservation of unknown SillyTavern `extensions`, and one-click `.card.json` / CCv3 `.png` export with default-ON **"Bundle workspace lorebooks into card (`character_book`)"** toggle.
  - **World Info / Lorebook Editor**: visual CRUD for `.lorebook.json` entries supporting primary/secondary keywords, `selectiveLogic`, signed `insertion_order` (including negative values), position/depth/probability, recursion toggles, search/filter, and one-click offline **QuickJS WASM EJS** sandbox validation.
- **`oh-story` `d1ee40d1a` genre-pack sync**:
  - Synced 28 updated genre-style packs completing all **22/22 short-story v2.1 empirical four-stage packs** plus the first **4 flagship long-story genre packs** (`都市高武异能`, `传统玄幻仙侠`, `历史架空权谋`, `古言宅斗重生`).

### Changed

- **Built-in `@opencode/plugin-browser` replaces `browser-cdp` and standalone `webfetch`**:
  - Retired the `browser-cdp` skill (`14 -> 13` bundled story skills) and 7 CDP-only scraper scripts (`agent-browser --cdp 9222`), and adopted upstream OpenCode's standalone `webfetch` removal (`#75741`, dropping `htmlparser2`).
  - Rebranded `@opencode/plugin-browser` prompts to OpenTrope and updated `story-long-scan`, `story-short-scan`, and `story-researcher` overlays to use OpenTrope Desktop's embedded Chromium (`tools.browser.*` + built-in `browser` skill), while preserving zero-browser pure-HTTP rank scripts (`qidian-rank-scraper.js`, `qimao-rank-scraper.js`, `aggregate-rank.js`), `websearch`, and Code Mode `fetch()` for headless CLI/TUI workflows.
- **Curated Dec 23–26 upstream OpenCode TS runtime sync**:
  - Ported 29 curated upstream TS fixes including Anthropic `message_stop` handling, Gemini repeated-token continuation guards, Google Interactions unsigned metadata fix, context-limit overflow classification, `models.dev` catalog refresh, decoded session history caching across steps (`#76317`), compaction buffer sizing, YAML-indicator frontmatter parsing, `./` glob matching, multi-word session search, Windows path/env fixes, and plugin symlink realpath reloads (keeping Google AI Ultra and vendor-locked endpoints excluded).
- **CI & release hardening**:
  - Cross-compiled Desktop CLI sidecars (`darwin-arm64`, `darwin-x64`, `windows-x64`) on `ubuntu-latest` in `.github/workflows/release-desktop.yml`, consolidated macOS packaging onto a single runner (`macos-15-intel` default), added Windows native `tar` extraction in `packages/cli/script/build.ts`, and extended post-publish npm verification to 10 minutes.

## [0.1.0-beta.1] - 2026-12-23

### Added

- **OpenTrope Desktop v1 for Windows (x64) and macOS (Apple Silicon & Intel)**:
  - Shipped standalone unsigned Electron + SolidJS desktop installers (`OpenTrope-0.1.0-beta.1-mac-arm64.{dmg,zip}`, `OpenTrope-0.1.0-beta.1-mac-x64.{dmg,zip}`, `OpenTrope-0.1.0-beta.1-win-x64-setup.exe`, `OpenTrope-0.1.0-beta.1-win-x64.zip`, and `SHA256SUMS.txt`) via parallel `.github/workflows/release-desktop.yml`.
  - Bundles the compiled platform CLI sidecar (`opentrope-cli`) for zero-terminal double-click startup, adopts/upgrades the shared local `serve --service` daemon against `~/.config/opentrope` so Desktop and CLI seamlessly share credentials, presets, and history, includes macOS menu CLI PATH installation (`~/.opentrope/bin/opentrope`), removes all remote telemetry (`@sentry/solid`) and upstream `opencode.ai` auto-updater hijack paths, replaces silent auto-updates with read-only GitHub Releases notifications, and ships OpenTrope branding (`com.opentrope.desktop`, `opentrope://`, generated `.icns`/`.ico` icons, default English UI with one-click Simplified Chinese toggle synced to `opentrope.locale`).
  - Built-in Desktop Story GUI plugin (`packages/gui-plugins/src/story/`): header mode switcher (`plan`/`write`/`tavern`/`build`) + branch/slot badges, graphical `/hub` and `/studio` (`/presets`) dialogs, right-hand 4-tab Story Workbench (`Variables` with inline edit + undo, `Outline & Chapters`, `Floors & Branches` with swipe/fork/rollback/distill/polish/merge, `Switches`), and zero-terminal graphical wizards for New Book, Asset/Manuscript Import, and `.otpack` Pack/Unpack.
  - **Opt-in strict offline CSP `<iframe sandbox>` (`opentrope.desktop_html_sandbox`, default `false`)**: Global & per-project toggle for safely rendering SillyTavern character-card HTML status bars inside `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">` with strict `default-src 'none'; connect-src 'none'` CSP, hostile meta/base stripping, zero parent-frame auth header injection, permanent View Raw toggle, and schema-validated bidirectional `postMessage` bridge (`resize`, `fill_input`, rate-limited `send_reply`, and undoable `patch_variables`).
- **Official built-in provider custom Base URL & transparent AI gateway overrides**:
  - Added non-destructive **Endpoint / Proxy Override** support in `/hub` (both TUI and Desktop) for official catalog providers (`google`, `openai`, `anthropic`, `deepseek`, `xai`, `openrouter`, etc.) without overwriting native provider packages or full model catalogs.
  - Applies universal, vendor-agnostic protocol suffix rules (`google` idempotently ensures `/v1beta`, `anthropic` idempotently ensures `/v1`, OpenAI-family paths preserved cleanly) consistently across live generation, background slot adapters, and connectivity probing; stores sensitive gateway headers (e.g. `cf-aig-authorization`, `x-gateway-token`) in the secure credential store or embedded `{env:VAR}` templates, defaults custom OpenAI/xAI endpoints to HTTP transport instead of WebSocket, and offers one-click Reset to Official Default.
- **`oh-story` `v0.14.0+` sync & decoupled native writing tools**:
  - Synced `zenstory-ai/oh-story` `v0.14.0+` (`f557d99`, 62 empirical genre packs: 38 long-form + 24 short-form with v2.1 archetypes, 14 skills, 7 subagents, 383 bundled template files; excluded upstream standalone web dashboard), updated canonical attribution in `NOTICE`, and aligned all 27 overlay targets with SillyTavern CCv3 cards, lorebooks, and MVU state.
  - Upgraded native TS tools (`story_ai_patterns`, `story_chapter_check`, `story_outline_view`) with decoupled `long` vs `short` pattern profiles, calm-simile (`平静比喻腔`) detection, dialectic-hedging/quote-emphasis rules, multi-line `【...】` panel masking/counting, and chapter outline contract verification.
- **Multi-format & idempotent incremental `opentrope import-manuscript`**:
  - Added zero-dependency `.epub` (OPF spine order) and `.docx` (`word/document.xml` heading/outline-level) parsers, automatic `UTF-8`/`UTF-16`/`GBK`/`GB18030` decoding (`--encoding auto|utf-8|gb18030`), base64 upload support for Desktop/remote servers, and smart idempotent incremental import (skipping existing chapters by default, `--append`, `--from-chapter <n>`, and non-destructive incremental `chapter-extractor` extraction that never overwrites existing user-edited character cards).
- **Curated Dec 21–23 upstream OpenCode fixes**:
  - Ported 21 clean upstream TS runtime fixes including single-pass `{env:...}`/`{file:...}` substitution, command-argument text safety, non-Git workspace file search, Windows default shell alias resolution, Anthropic `schema_enforcement_failed` stream handling, `@skill-id` direct attachment without popup, and client SSE live replay preservation.

## [0.1.0-alpha.4] - 2026-12-19

### Added

- **Workspace sharing & backup (`opentrope pack` / `opentrope unpack`)**: Added OpenTrope-to-OpenTrope `.otpack` archives (standard ZIP + `manifest.json` with SHA-256 checksums and stripped-items log) across three tiers: default share pack (`设定/**`, `大纲/**`, sanitized shareable `opentrope.json` keys, `.opentrope/overlays.json`, `.opentrope/xbgetvar-map.json`, and earliest `.opentrope/initial-variables.json`), `--include-manuscript` (adds `正文/**`, excluding `正文/.history/**`), and `--full` (adds `追踪/**` with `VACUUM INTO` clean `追踪/state.db` backup and derived-view refresh on unpack). Strictly strips API keys, credential headers, provider configs, `opentrope.models`, session data, and external absolute paths at every tier; enforces zip-slip rejection, entry/size caps, pre-write SHA-256 verification, interactive/`--yes`/`--json` conflict handling, and prints a post-unpack `/hub` setup hint.
- **Plain-text & Markdown manuscript import (`opentrope import-manuscript`)**: Added local chapter splitting for single `.txt`/`.md` files and natural-sorted directories supporting Arabic/Chinese `第N章` headings, Markdown `#`/`##` headings, and custom `--split-regex`, auto-initializing workspaces in `long` mode, writing `正文/第XXX章_标题.md`, and committing a per-chapter SQLite snapshot for every imported chapter. When a `logistics` model slot is configured (and `--deterministic` is omitted), runs `chapter-extractor` to generate character cards, lorebook, `大纲/大纲.md` with per-chapter outlines, and an initial variable tree via existing card/lorebook projection, reporting `usedLlm` and `resolvedModel`; updated the `@story-import` skill overlay to recommend `opentrope import-manuscript`.
- **Audited upstream OpenCode improvements**: Ported 59 curated upstream fixes and improvements from `anomalyco/opencode` (`85d6d1dd..20461dfee`), including immediate first-delta streaming TTFT, Claude 1M-context compaction cap (~367k) paired with the removed-model guard, server HTTP keep-alive 60s / gzip SSE `/api/event` / weak ETag 304, collapsible TUI compaction summaries, full `/timeline` history loading, nested `@` reference completion, clipped skill descriptions below picker lists, Azure Foundry Claude prompt caching, and Anthropic/Bedrock `tool_use`/media cache markers.

### Fixed

- **Post-publish npm verification against Cloudflare CDN lag (`script/opentrope-release.ts`)**: Switched `verifyPublishedPackages` to poll all published packages concurrently over a shared 6-minute window using cache-busted direct version and `/-/package/<pkg>/dist-tags` checks, and replaced `npm view` in `isVersionPublished` with cache-busted HTTP checks so Cloudflare's 300s packument cache is never poisoned before publish.
- **Upstream security, data-integrity & stability fixes**: Hardened `Media.download` against cross-origin redirect credential leaks, scoped MCP headers strictly to same-origin OAuth requests, waited for global plugins before `auth logout` revocation, prevented empty `toModelOutput` arrays from leaking raw tool output, recovered SQLite session sequence numbers across all four event/session tables, prevented Mermaid layout errors from crashing TUI, locked `prompt-stash.jsonl` across terminals with `Flock`, added NFC Unicode normalization in patch matching, fixed `!` accidentally entering shell mode while typing prose, replayed OpenRouter `reasoning_details` across tool calls, unwrapped array-wrapped Google/Vertex streaming errors, settled subagent jobs atomically on terminal publication failure, and fixed non-interactive `run` child-session exit hangs.

## [0.1.0-alpha.3] - 2026-12-14

### Added

- **Live `tavern` floor recording, branch-backed history hydration & output regex cleaning**: Every `tavern` turn now runs stacked preset + character card output regex cleaning (`StackedProseCleaner`), persists both user and assistant floors (preserving raw output alongside cleaned text) onto the active branch in `追踪/state.db`, pushes SSE updates, and hydrates active branch floors as conversation history so branch switches, rollbacks, swipe switches, and imported SillyTavern chats continue seamlessly.
- **Automatic dual-track variable settlement, layered summaries & per-chapter snapshots**: Wired `setOpenTropeServiceLlmHooks` at server startup (`main` / `planner` / `logistics`), added `opentrope.settlement` (`auto` | `inline-only` | `off`, default `auto`, also in `/settings`), applied inline `<UpdateVariable>` / JSON Patch tags with zero extra LLM calls (Track A) and background `logistics` extraction + layered summary refresh (Track B), and committed forkable `state.db` snapshots whenever `narrative-writer` auto-saves a chapter.
- **LLM-backed Distill, Polish & `import-chat --mode literary_recast`**: Connected Distill (`planner`), Polish (`main`), and `import-chat --mode literary_recast` (`main`) to live slot models with automatic fallback (and `--deterministic` CLI flag) when unconfigured, plus an inline model confirmation banner in the TUI Branches panel.
- **Native writing & book-analysis tools + project `xbgetvar` overrides**: Registered `story_chapter_check`, `story_ai_patterns`, `story_outline_view`, and `story_export_analysis_cards` as native agent tools aligned with skill overlays, and added Zod-validated `.opentrope/xbgetvar-map.json` overrides.
- **Unified Providers & Models Hub (`/hub`), slot vs `/models` precedence & credential-only keys**: Consolidated `/connect`, `/models` (`ctrl+a`), sidebar "Getting started", and Settings into `/hub` (alias `/opentrope-config`), combining signed-in integrations and custom Base URL gateways, adding a real model picker on Slots + session-effective preview, prompting "This session only" vs "Save as `<slot>`" when picking models in `/models`, banning plaintext secrets in global & project `opentrope.json(c)`, and providing one-time plaintext key migration (`POST /api/experimental/opentrope/config/providers/migrate`).
- **Preset Studio merge (`/studio`), full panel keyboard control & inline variable editing**: Moved alternate greetings and Ch.1 outline seed into Preset Studio, streamlined the Workbench Switches tab into a read-only summary, added full keyboard navigation (`Tab`/`1`–`4`, arrows, `Space`, `Enter`, `Esc`) across Workbench, Sidebar, and Preset Studio, and added inline variable editing + undo (`POST /api/experimental/opentrope/state/variables`).
- **Short slash commands, user-bindable OpenTrope keybinds, `/status` page & hidden advanced commands**: Added `/hub`, `/studio`, `/workbench [tab]`, `/mode [mode]`, OpenTrope `/status` (`ctrl+x s`), bindable `OpenTropeKeybinds` (`ctrl+x v/h/k/j/d/s`), global hiding of non-writing upstream commands behind Settings → **Show advanced commands** (`show_advanced_commands`), and full Simplified Chinese localization for OpenTrope dialogs, Config Hub wizards, Settings rows, and upstream palette/slash titles.
- **Bundled QuickJS WASM + post-publish release verification**: Embedded QuickJS `emscripten-module.wasm` inside single-file compiled binaries with a live QuickJS EJS execution probe in `.github/workflows/release.yml`, and added post-publish npm registry verification in `script/opentrope-release.ts`.

### Fixed

- **14 audited TUI & mode-sync defects**: Unified mode switching via one `setStoryMode` path (fixing workbench mode bar, home screen switches, `Shift+Tab` server/overlay sync, `plan` overlay mapping, and `opentrope.mode` default-agent resolution; `Shift+Tab` now cycles `plan`/`write`/`tavern` only in story workspaces), removed disconnected Settings fallback controllers, preserved `locale` on Config Hub reopen, removed dead `[Sidebar]` button and dead `ctrl+u` keybind, resolved `<leader>q` double-binding, displayed a toast when opening Workbench outside a session, and cleaned up leftover OpenCode branding in `usage.tsx` and session banners.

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

[0.1.0-beta.3]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-beta.1
[0.1.0-alpha.4]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.4
[0.1.0-alpha.3]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.3
[0.1.0-alpha.2]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.1
[0.1.0-alpha.0]: https://github.com/opentrope/opentrope/releases/tag/v0.1.0-alpha.0
