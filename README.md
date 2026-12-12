<p align="center">
  <a href="https://github.com/opentrope/opentrope">
    <picture>
      <source srcset=".github/assets/logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-light.svg" alt="OpenTrope logo" width="120">
    </picture>
  </a>
</p>
<h1 align="center">OpenTrope</h1>
<p align="center">The open-source AI writing &amp; interactive-roleplay agent for your terminal.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/opentrope"><img alt="npm" src="https://img.shields.io/npm/v/opentrope?style=flat-square" /></a>
  <a href="https://github.com/opentrope/opentrope/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/opentrope/opentrope/ci.yml?branch=main&style=flat-square&label=ci" /></a>
  <a href="./LICENSE"><img alt="License: AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a>
</p>

> [!WARNING]
> **Alpha software.** OpenTrope is in early alpha (`0.1.0-alpha.x`). Commands, config keys and on-disk formats may change between releases without migration. Back up your manuscripts and use it at your own risk.

---

OpenCode writes **code**; OpenTrope writes **tropes**: premises, character archetypes and long-form story. It is a fork of [OpenCode](#acknowledgements) rebuilt for two kinds of writing that usually live in separate tools:

- **Web-novel production**: planning, outlining, chapter drafting, review and de-AI polishing.
- **Interactive roleplay**: SillyTavern-compatible character cards, lorebooks and presets, with branchable story state.

OpenTrope is released under **AGPL-3.0-only**.

## Installation

```bash
npm i -g opentrope      # or: bun add -g opentrope / pnpm add -g opentrope
```

This installs two commands, `opentrope` and the short alias `otr`. Prebuilt native binaries come as optional dependencies for macOS (arm64, x64), Linux (x64, arm64) and Windows (x64).

```bash
opentrope --version
otr                     # launch the interactive TUI in the current directory
```

## Quick start

```bash
# 1. Create a book workspace (long-form scaffold by default; --mode short for a 3-file layout)
opentrope init "My Story" --genre fantasy

# 2. Bring in SillyTavern assets
opentrope import-card ./character.png            # CCv2 / CCv3 .png or .json, embedded lorebook included
opentrope import-preset ./preset.json --provider my-relay --model-glob "*claude*"
opentrope import-chat ./chat.jsonl --mode literary_recast

# 3. Write, plan or roleplay in the TUI
otr

# 4. Export characters back to SillyTavern
opentrope export-card "Alice" --format png --out ./alice.png
```

Run `opentrope <command> --help` for every flag.

## Features

### Three primary modes

| Mode     | What it does                                                                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan`   | Premise, characters, worldbuilding, volume and chapter outlines. Manuscript chapters stay read-only.                                                                                                                      |
| `write`  | Chapter drafting with Stream-to-Disk generation: prose streams straight to the chapter file while tool calls are kept out of creative turns. Also covers daily updates, rewrites, multi-angle review and de-AI polishing. |
| `tavern` | Roleplay and rehearsal on a copy-on-write branch of any chapter snapshot. Promote good scenes back into an outline, a chapter, or the main-line variables.                                                                |

### SillyTavern compatibility

- **Character cards**: CCv2 / CCv3 import and export as PNG or JSON, multiple opening routes (`alternate_greetings`), and deduplication of shared lorebook entries across cards. OpenTrope-specific data lives in `data.extensions.opentrope`, so exported cards still load in SillyTavern.
- **World Info / lorebooks**: keyword triggering, recursion, insertion order, depth and position semantics.
- **Chat Completion presets**: PromptManager-style assembly, regex scripts and macros. Presets can be bound per `(provider, model glob)`, with non-destructive per-mode overlays that leave the original preset JSON untouched.
- **Chat import**: turns SillyTavern `.jsonl` / `.txt` exports into a book workspace, either recast as prose chapters (`literary_recast`) or cleaned and split as-is (`clean_split`).
- **Sandboxing**: card scripts never fetch remote code. Supported dynamic logic runs in an offline QuickJS (WASM) sandbox.

### Story state: MVU variable tree and branches

- A unified dynamic variable tree (MVU style: `[initvar]` plus RFC 6902 JSON Patch updates) tracks time and place, character state, relationships, foreshadowing and reader-knowledge gaps.
- Copy-on-write snapshots and branches per chapter or roleplay floor, so you can roll back, fork a playthrough, and merge it back.
- Layered story summaries and dual-track settlement: inline variable updates are applied directly, and everything else is extracted asynchronously by a low-cost logistics model.

### oh-story writing workflows

Built-in `/story-*` skills and subagents adapted from oh-story, including `/story`, `/story-long-write`, `/story-short-write`, `/story-long-analyze`, `/story-short-analyze`, `/story-long-scan`, `/story-short-scan`, `/story-import`, `/story-review`, `/story-deslop`, `/story-cover` and `/story-publish`.

### Bring your own models

- Any OpenAI-compatible, OpenAI Responses, Anthropic or Google endpoint, configured with a custom `baseURL`, headers and model-ID mapping. Quick templates are included for common relays and providers (NewAPI, OneAPI, DeepSeek, SiliconFlow, Volcengine Ark, Zhipu and Bailian coding plans).
- Models are referenced as `providerID/modelID`.
- Three routing slots: `main` (prose and roleplay), `planner` (architecture and character design) and `logistics` (variable extraction, summaries, consistency checks). Each slot falls back to the next (`logistics` → `planner` → `main` → `model`).

```jsonc
// ~/.config/opentrope/opentrope.jsonc (global) or ./opentrope.jsonc (per project)
{
  "providers": {
    "my-relay": {
      "protocol": "openai-compatible",
      "baseURL": "https://relay.example.com/v1",
      "apiKey": "{env:MY_RELAY_API_KEY}",
      "models": { "claude-sonnet-4-5": {}, "deepseek-chat": {} },
    },
  },
  "model": "my-relay/claude-sonnet-4-5",
  "opentrope": {
    "mode": "write",
    "models": {
      "main": "my-relay/claude-sonnet-4-5",
      "planner": "my-relay/claude-sonnet-4-5",
      "logistics": "my-relay/deepseek-chat",
    },
  },
}
```

> [!TIP]
> Keep API keys in environment variables (`{env:NAME}`) instead of writing them into config files you might commit.

### Isolated from OpenCode

OpenTrope uses its own config files (`opentrope.json` / `opentrope.jsonc`, `.opentrope/`) and its own XDG directories (`~/.config/opentrope`, `~/.local/share/opentrope`, `~/.cache/opentrope`, `~/.local/state/opentrope`). It never reads or writes an existing OpenCode installation's `opencode.json` or data. Each directory can be overridden with `OPENTROPE_CONFIG_DIR`, `OPENTROPE_DATA_DIR`, `OPENTROPE_CACHE_DIR` and `OPENTROPE_STATE_DIR`.

## Links

- Source and issues: https://github.com/opentrope/opentrope
- Website and documentation: `opentrope.com` (coming soon)

## Contributing

Contributions are welcome. See [AGENTS.md](./AGENTS.md) for the repository layout, branch model and conventions. Community guidelines (contributing, code of conduct, security policy) are inherited from the [opentrope/.github](https://github.com/opentrope/.github) organization repository.

Please report security issues privately as described in the organization security policy, not in public issues.

## Acknowledgements

OpenTrope stands on the shoulders of these projects. Full license texts and copyright notices are in [NOTICE](./NOTICE).

| Project                                                 | License  | How OpenTrope uses it                                                                                                                 |
| ------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| OpenCode (`anomalyco/opencode`)                         | MIT      | The agent runtime, TUI, server and plugin foundation. OpenTrope is a fork; upstream packages keep their original `@opencode/*` names. |
| oh-story-claudecode (`zenstory-ai/oh-story-claudecode`) | MIT      | Web-novel writing methodology, skills, genre packs and subagent roles, adapted into built-in workflows.                               |
| SillyTavern (`SillyTavern/SillyTavern`)                 | AGPL-3.0 | Card, World Info, preset and regex behavior, ported into `packages/tavern-compat`.                                                    |

OpenTrope is an independent community project. It is not affiliated with or endorsed by the OpenCode, oh-story or SillyTavern teams.

## License

[GNU Affero General Public License v3.0 only](./LICENSE) (`AGPL-3.0-only`). If you run a modified version as a network service, the AGPL requires you to offer its source to that service's users.
