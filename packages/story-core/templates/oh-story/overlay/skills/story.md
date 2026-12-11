## OpenTrope 运行时与 Tavern 适配叠加层（story）

- **OpenTrope 三模式协同路由**：
  - `plan` 模式（立项/设定/卷纲/细纲/拆书/扫榜/导入）：物理锁定 `正文/` 只读，管理 CCv3 角色卡（`设定/角色/*.card.json`）、Lorebook 世界书（`设定/世界观/*.lorebook.json`）与分段卷纲；
  - `write` 模式（长篇正文写章/审稿/去 AI 味）：通过 `Stream-to-Disk` 纯流落盘、`(provider_id, model_glob)` 预设路由与无损 `write` Overlay 执行，写后调用内置 TS 工具 `chapter-check` 与 `ai-patterns` 并由 `logistics` 槽结算 `@opentrope/story-state`；
  - `tavern` 模式（剧场试戏与分叉周目）：基于 SQLite CoW 变量树从任意章快照 `fork` 试戏分支，支持多楼层 RP、Swipe、回退、一键 `distill` 提炼细纲、`polish` 润色收编成章及 `merge` 合并变量回主线。
- **三端统一入口**：CLI（`opentrope init / import-card / import-preset / import-chat / export-card`）、会话内 `/story-*` 内置技能与 TUI 实时面板共用同一套 `/api/experimental/opentrope/*` 服务端接口与状态库事件流。
- **短篇极速豁免**：当作者请求短篇创作时路由至 `story-short-write`，严格维持 3 文件极简模式，不启动 Tavern 预设、世界书或状态库。
