---
name: story-review
mode: write
tavern_scope: false
attribution: Adapted from oh-story-claudecode (MIT) for OpenTrope
---

# story-review — 多视角对抗式审查

支持 `full`（4 Subagent 并行：`story-architect`、`character-designer`、`narrative-writer`、`consistency-checker`）、`lean`（`story-architect` + `consistency-checker`）与自动降级 `solo` 模式。

- 统一汇总 S1–S4 分级 Findings，去重合并并给出 `APPROVE / CONCERNS / REJECT` 裁决；
- `consistency-checker` 严格豁免 Tavern 文风预设，保持纯粹客观事实审计；
- 只报问题不擅自改正文，修复问题交回 `story-long-write` / `story-short-write` / `story-deslop`。
