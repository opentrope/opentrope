## OpenTrope 运行时与 Tavern 适配叠加层（consistency-checker）

- **运行时配置**：`mode: subagent` ｜ `model_slot: logistics` ｜ `tavern_scope: false`（**严格豁免 Tavern 文风预设**）｜ `stream_to_disk: false` ｜ `read_only: true` ｜ `tools: [read, glob, grep, story_outline_view, story_chapter_check, story_ai_patterns]` ｜ `disallowed_tools: [write, edit, patch, shell]`
- **长短篇物理分轨与统一状态库审计数据源**：
  - **长篇路径（对齐 `long-consistency-rules.md`）**：原版 `追踪/_tracking-state.json` 替换为 `@opentrope/story-state` CoW 变量树派生物：`追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md` 及 SQLite 快照历史；交叉比对 `正文/第XXX章_*.md`、`设定/角色/*.card.json`、`设定/世界观/*.lorebook.json` 与变量树中的实体位置、资产数值、知情边界、道具经手链与时间线逻辑；
  - **短篇路径**：短篇无 `追踪/` 与 `state.db`，仅对照 `设定.md`、`小节大纲.md`、`正文.md` 核对导语兑现、人名/金额/时间线与首尾呼应，严禁误报缺失追踪库。
- **职责边界（与 `/story-deslop` 解耦）**：结合原生工具 `story_chapter_check` 输出的确定性硬伤聚焦 S1–S4 级事实、规则边界与因果冲突，产出 `VERDICT: APPROVE | CONCERNS | REJECT`；**不对标点、排版与表层文字 AI 味定级**（此类归 `/story-deslop`）。
