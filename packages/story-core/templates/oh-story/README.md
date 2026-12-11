# OpenTrope Writing Methodology Templates (`oh-story-claudecode`, MIT + OpenTrope Tavern Overlay)

This directory holds OpenTrope's complete, upstream-syncable port of the MIT-licensed
[`zenstory-ai/oh-story-claudecode`](https://github.com/zenstory-ai/oh-story-claudecode)
web-novel engineering methodology, cleanly split into two layers:

- **`upstream/`** *(NEVER mutate manually)* — Verbatim MIT copy of all 14 `oh-story-claudecode`
  skills (`story*` + `browser-cdp`), all **22 long-form** and **14 short-form** genre style packs,
  all **7 subagent templates**, and all workflow/deslop/review reference manuals (`flow-opening-plan.md`,
  `flow-outline.md`, `flow-drafting.md`, `flow-revision.md`, `deslop-guide.md`, `banned-words.md`,
  `genre-readers.md`, `agent-quality.md`, etc.), tracked with exact SHA-256 digests in
  [`upstream/manifest.json`](./upstream/manifest.json) and [`upstream/LICENSE.MIT`](./upstream/LICENSE.MIT).
- **`overlay/`** *(OpenTrope Tavern-adapted layer)* — Additive adaptation notes and patch manifests
  ([`overlay/overlay-manifest.json`](./overlay/overlay-manifest.json)) layered over `upstream/` at
  runtime by `TemplateLoader` in `@opentrope/story-core`:
  - `设定/角色/{名}.md` -> CCv3 `*.card.json` + derived `.md`
  - `设定/世界观/` -> SillyTavern-compatible `*.lorebook.json` + dynamic World Info trigger
  - `追踪/_tracking-state.json` & `storyctl.js` -> `@opentrope/story-state` SQLite CoW variable tree
    + built-in deterministic TypeScript tools (`outline-view`, `chapter-check`, `ai-patterns`)
  - `tavern` mode CoW branch rehearsal, dual-layer `story-long-analyze`, `.jsonl`/`.txt` `story-import`,
    and lean 3-file `story-short-write` preservation.

## Syncing Upstream Updates

```bash
bun run sync:oh-story --dry-run --source <local-dir-or-git-url>
```

`script/sync-oh-story.ts` compares SHA-256 digests against `upstream/manifest.json`, reports
added/modified/removed files, and checks `overlay/overlay-manifest.json` to flag any upstream
changes touching an overlaid target file.

All upstream files carry MIT attribution per [LICENSE.MIT](./LICENSE.MIT).
