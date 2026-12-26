# OpenTrope Writing Methodology Templates (`oh-story`, MIT + OpenTrope Tavern Overlay)

This directory holds OpenTrope's complete, upstream-syncable port of the MIT-licensed
[`zenstory-ai/oh-story`](https://github.com/zenstory-ai/oh-story) (formerly `oh-story-claudecode`)
web-novel engineering methodology, cleanly split into two layers:

- **`upstream/`** *(NEVER mutate manually)* — Verbatim MIT copy of all **13 `oh-story`
  writing skills** (`story*`), all **38 long-form** and **24 short-form** genre style packs
  (**62 empirical genre packs** total, including 22/22 v2.1 short-story packs and flagship long-story packs),
  all **7 subagent templates**, and all workflow/deslop/review reference manuals (`flow-opening-plan.md`,
  `flow-outline.md`, `flow-drafting.md`, `flow-revision.md`, `deslop-guide.md`, `banned-words.md`,
  `signal-index.md`, `genre-readers.md`, `agent-quality.md`, etc.), tracked with exact SHA-256 digests in
  [`upstream/manifest.json`](./upstream/manifest.json) and [`upstream/LICENSE.MIT`](./upstream/LICENSE.MIT).
  Upstream's standalone ZenStory web dashboard (`story/scripts/dashboard-server.mjs`, `story/assets/**`,
  `story/references/dashboard-and-update.md`) and legacy external Chrome CDP tooling (`browser-cdp/**`
  and CDP-only rank scrapers) are intentionally excluded; OpenTrope provides its own integrated
  TUI `/workbench`, Desktop Story Workbench, and built-in `@opencode/plugin-browser` (`browser` skill
  + `tools.browser.*`), while retaining zero-browser pure-HTTP rank & aggregation scripts
  (`qidian-rank-scraper.js --mode mobile`, `qimao-rank-scraper.js --source library`, `aggregate-rank.js`).
- **`overlay/`** *(OpenTrope Tavern-adapted layer)* — Additive adaptation notes and patch manifests
  ([`overlay/overlay-manifest.json`](./overlay/overlay-manifest.json)) layered over `upstream/` at
  runtime by `TemplateLoader` in `@opentrope/story-core`:
  - `设定/角色/{名}.md` -> CCv3 `*.card.json` + derived `.md`
  - `设定/世界观/` -> SillyTavern-compatible `*.lorebook.json` + dynamic World Info trigger
  - `追踪/_tracking-state.json` & `storyctl.js` -> `@opentrope/story-state` SQLite CoW variable tree
    + built-in deterministic TypeScript tools (`story_outline_view`, `story_chapter_check`, `story_ai_patterns`, `story_export_analysis_cards`)
  - `tavern` mode CoW branch rehearsal, dual-layer `story-long-analyze`, multi-format `.txt`/`.md`/`.epub`/`.docx` + `GB18030` + incremental `story-import` & `.jsonl`/`.txt` SillyTavern chat import,
    and lean 3-file `story-short-write` preservation.

## Syncing Upstream Updates

```bash
bun run sync:oh-story --dry-run --source <local-dir-or-git-url>
```

`script/sync-oh-story.ts` compares SHA-256 digests against `upstream/manifest.json`, reports
added/modified/removed files, and checks `overlay/overlay-manifest.json` to flag any upstream
changes touching an overlaid target file.

All upstream files carry MIT attribution per [LICENSE.MIT](./LICENSE.MIT).
