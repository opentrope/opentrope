## OpenTrope 运行时与 Tavern 适配叠加层（story-review）

- **与 `/story-deslop` 严格职责解耦（只诊不改）**：
  - `story-review` 专审故事卖点、商业毒点与首屏留存、人物 OOC 与对话张力、跨章事实与伏笔一致性，**不对表层文字 AI 腔、标点与排版做 S1–S4 定级**（此类文字精修在剧情定稿后交 `/story-deslop`）；
  - 审稿基准自动按长短篇与平台分流，并结合 62 份题材包（38 长篇 + 24 短篇）中已选主/辅题材包切片核对。
- **原生 3 正交子代理并行审稿与 ScopeGate 隔离**：
  - `full` 模式（默认推荐）并行调度 OpenTrope 原生注册的 **3 位正交子代理**：`story-architect`（结构/商业留存）、`character-designer`（人设/对话/CP 张力）、`consistency-checker`（跨章事实/伏笔/规则逻辑）；
  - `lean` 模式调度 `story-architect` + 按本稿主要风险二选一（`consistency-checker` 或 `character-designer`）；子代理不可用时自动降级 `solo`；
  - `consistency-checker` 运行于 `logistics` 槽且 `tavern_scope: false`，长篇直接核验 `@opentrope/story-state` 的 `追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md` 与 `设定/世界观/*.lorebook.json`（短篇仅核对三单文件），不受文风预设干扰。
- **轻量确定性前置体检（替代原版 Node 脚本）**：
  - 审稿前（大纲/卷纲跳过）直接调用原生工具 `story_chapter_check`（获取硬退化 `blocking` 问题，置顶列于「必须改」）与 `story_ai_patterns`（按篇幅传入 `mode: "long" | "short"` 仅取计数，在报告末尾附一行白话提示转 `/story-deslop`）。
