## OpenTrope 运行时与 Tavern 适配叠加层（story-review）

- **原生子代理并行审稿与 ScopeGate 隔离**：
  - `full` 模式并行调度 OpenTrope 原生注册的 4 位子代理（`story-architect`、`character-designer`、`narrative-writer`、`consistency-checker`）；`lean` 模式调度 `story-architect` + `consistency-checker`；缺失时自动降级 `solo`；
  - `consistency-checker` 运行于 `logistics` 槽且 `tavern_scope: false`，直接核验 `@opentrope/story-state` 的 `追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md` 与 `设定/世界观/*.lorebook.json`，不受文风预设干扰。
- **确定性前置体检**：审稿前直接调用原生工具 `story_chapter_check` 与 `story_ai_patterns` 获取结构化 Findings，避免模型重复数标点与查禁用词。
