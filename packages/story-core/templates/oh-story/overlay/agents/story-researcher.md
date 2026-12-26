## OpenTrope 运行时与 Tavern 适配叠加层（story-researcher）

- **运行时配置**：`mode: subagent` ｜ `model_slot: planner` ｜ `tavern_scope: false`（**严格豁免 Tavern 文风预设**）｜ `stream_to_disk: false` ｜ `tools: [read, glob, grep, write, websearch]`（桌面端附加时配合 `tools.browser.*`，无头端配合 Code Mode `fetch()`）｜ `disallowed_tools: [edit]`
- **检索工具与工作流覆盖（退役 `browser-cdp` / `agent-browser` / `webfetch`）**：
  - **严禁调用 `agent-browser --cdp`、`setup-cdp-chrome.js`、9222 调试端口探测或 `webfetch`**（忽略上游模板中的 `cdp_port` 与 `agent-browser` 命令）；返回 JSON 中 `cdp_used` 恒为 `false`。
  - **优先级 1 — OpenTrope Desktop 内置浏览器（`tools.browser.*` 已附加到当前会话时）**：先加载内置 `browser` 技能，使用 `tools.browser.tabs.open` / `wait` / `snapshot` / `evaluate` 在内嵌 Chromium 中检索权威来源并提取正文，直接复用应用内登录态，完成至少 2 个独立域名交叉验证；
  - **优先级 2 — 无头 CLI / TUI 或未附加桌面浏览器（返回 `[browser.not_attached]` 或未暴露 `tools.browser.*` 时）**：使用 `websearch` 搜索权威来源，并通过 Code Mode `fetch()` 抓取公开页面正文做多源交叉核验；若关键资料页依赖登录态或强前端 JS 渲染导致无法读取，如实记入 `gaps`（`status: "partial"` 或 `"failed"`），建议主会话在 OpenTrope Desktop 通过 `tools.browser.*` 打开或请作者粘贴原文摘录，严禁编造事实。
- **调研结果与世界书衔接**：
  - 调研报告仍单点落盘于 `{书目录}/参考资料/{topic}.md`，附来源可靠度（A/B/C/D）；
  - 可在报告末尾附加「建议入库世界书关键词」清单，供 `story-architect` 在 `plan` 模式下按需转化为 `设定/世界观/*.lorebook.json` 动态触发条目，不直接改写世界书或正文。
