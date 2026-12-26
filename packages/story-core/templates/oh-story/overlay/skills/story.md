## OpenTrope 运行时与 Tavern 适配叠加层（story）

- **OpenTrope 三模式协同路由**：
  - `plan` 模式（立项/设定/卷纲/细纲/拆书/扫榜/导入）：物理锁定 `正文/` 只读，管理 CCv3 角色卡（`设定/角色/*.card.json`）、Lorebook 世界书（`设定/世界观/*.lorebook.json`）、分段卷纲与 62 份题材包（38 长篇 + 24 短篇）；
  - `write` 模式（长篇正文写章/去 AI 味）：通过 `Stream-to-Disk` 纯流落盘（自动清洗并备份至 `正文/.history/`）、`(provider_id, model_glob)` 预设路由与无损 `write` Overlay 执行，写后调用原生工具 `story_chapter_check` 与 `story_ai_patterns` 并由 `logistics` 槽结算 `@opentrope/story-state`；
  - `tavern` 模式（剧场试戏与分叉周目）：基于 SQLite CoW 变量树从任意章快照 `fork` 试戏分支，支持多楼层 RP、Swipe、回退、一键 `distill` 提炼细纲、`polish` 润色收编成章及 `merge` 合并变量回主线。
- **审稿与去味解耦顺序**：先 `/story-review`（只诊不改，3 个正交子代理查卖点/毒点/人设/跨章事实逻辑），剧情定稿后再 `/story-deslop`（默认改稿，调用 `story_ai_patterns` 与 `story_chapter_check` 清理 AI 腔、平静比喻腔与标点）。
- **工作台与版本更新覆盖（禁止启动上游独立网页 Dashboard）**：
  - **严格禁用 `dashboard-server.mjs` 与上游 ZenStory 独立网页服务**：OpenTrope 未引入且禁止执行 `node .../scripts/dashboard-server.mjs` 或读取 `references/dashboard-and-update.md`；
  - 当用户说 `/story dashboard`、「打开工作台」「看拆文库」「浏览项目文件」时，直接引导使用 **OpenTrope TUI `/workbench`**（终端故事工作台面板）或 **OpenTrope Desktop 右侧 Story Workbench**（变量树 / 大纲与章节 / 楼层与分支 / 世界书与开关）；
  - 当用户问「检查更新」「升级工具箱」时，不运行 `npx skills add zenstory-ai/oh-story` 或上游插件更新命令，改为提示通过 OpenTrope CLI（`npm install -g opentrope`）或 OpenTrope Desktop / GitHub Releases 升级。
- **内置技能清单与浏览器路由覆盖（退役 `browser-cdp`）**：
  - OpenTrope 内置 **13 个 `/story*` 写作技能**（`browser-cdp` 已完全退役），另由底座 `@opencode/plugin-browser` 提供内置 `browser` 技能与 `tools.browser.*` 工具集；
  - 当用户请求浏览器操作、页面抓取或复用登录态（覆盖上游路由表中 `/browser-cdp` 条目）时，**严禁调用 `/browser-cdp`、外部 `agent-browser` CLI 或探测/启动 `9222` 调试端口**：
    - 在 **OpenTrope Desktop** 会话（`tools.browser.*` 已附加）中，先加载内置 `browser` 技能，直接通过 `tools.browser.tabs.open` / `wait` / `snapshot` / `evaluate` 操控内嵌 Chromium 并复用应用内登录态；
    - 在无头 **CLI / TUI** 会话（返回 `[browser.not_attached]`）中，降级使用 `websearch` / Code Mode `fetch()`，或引导作者在 OpenTrope Desktop 打开当前会话 / 粘贴页面内容。
- **三端统一入口**：CLI（`opentrope init / import-card / import-preset / import-chat / import-manuscript / export-card / pack / unpack`）、会话内 13 个 `/story*` 内置技能与内置 `browser` 技能、TUI `/workbench` 与 Desktop 桌面工作台共用同一套 `/api/experimental/opentrope/*` 服务端接口与状态库事件流。
- **短篇极速豁免**：当作者请求短篇创作时路由至 `story-short-write`（物理隔离长篇规则），严格维持 3 文件极简模式，不启动 Tavern 预设、世界书或状态库。
