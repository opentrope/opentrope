# OpenTrope Writing Methodology Templates (Adapted from `oh-story-claudecode`, MIT)

This directory contains the refactored built-in 7 Subagent templates, 14 Skill
workflow templates, and genre-style blueprints adapted from the MIT-licensed
`zenstory-ai/oh-story-claudecode` web-novel engineering methodology for
OpenTrope's native runtime:

- `agents/` — 7 built-in OpenTrope Subagents (`story-architect`, `narrative-writer`,
  `character-designer`, `consistency-checker`, `chapter-extractor`,
  `story-explorer`, `story-researcher`).
- `skills/` — 14 built-in OpenTrope Skills covering long-form writing, lean
  3-file short-story writing, dual-layer analyze-to-tavern export, SillyTavern
  chat import, multi-perspective review, 3-layer deslopping, trend scanning,
  cover design, publishing sheets, setup, and optional CDP research.
- `genre-styles/` — Long-form (22 genres) and short-form (14 genres) style
  pack index and baseline blueprints.

All files in this template directory carry MIT attribution per [LICENSE.MIT](./LICENSE.MIT)
and are loaded dynamically at runtime via `TemplateLoader` in `@opentrope/story-core`.
