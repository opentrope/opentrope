## OpenTrope 运行时与 Tavern 适配叠加层（story-setup）

- **OpenTrope 原生内置零手工部署（对齐 `oh-story` v0.14.0+ / `agents_version: 51`）**：
  - OpenTrope 已将 7 个写作子代理、**13 个 `/story*` 写作技能**、内置 `browser` 技能（`@opencode/plugin-browser`，`tools.browser.*`）、62 套实证题材包（38 长篇 + 24 短篇）与 4 个原生写作工具（`story_ai_patterns`、`story_chapter_check`、`story_outline_view`、`story_export_analysis_cards`）原生注册为底座内置能力，不再需要把模板复制到 `.claude/`、`.opencode/` 或 `.codex/`，也不部署上游独立的 `dashboard-server.mjs`（工作台统一走 OpenTrope TUI `/workbench` 与 Desktop Story Workbench）；
  - 上游 `browser-cdp` 技能已退役，**无需安装外部 `agent-browser` CLI 或开启 Chrome `9222` 调试端口**：桌面端会话自动附加 OpenTrope Desktop 内嵌 Chromium（加载内置 `browser` 技能调用 `tools.browser.*` 并复用应用内登录态），无头 CLI / TUI 自动降级纯 HTTP 采集、`websearch` 或 Code Mode `fetch()`；
  - 本技能聚焦初始化与检查 OpenTrope 项目及全局配置：
    1. 配置目录隔离：严格读写 `~/.config/opentrope`、`~/.local/share/opentrope` 与项目 `.opentrope/`（不静默读写官方 `opencode` 目录）；
    2. 三档模型槽与透明网关配置：`opentrope.json` 中的 `main` / `planner` / `logistics`（使用 `providerID/modelID` 键）与 `/hub` 服务商/自定义 Endpoint 配置；
    3. 预设路由与多源资产导入：引导 `opentrope init`、`opentrope import-card`、`opentrope import-preset`、`opentrope import-chat`、`opentrope import-manuscript` 与 `.otpack` 打包解包；
    4. 上游方法论同步检查：可通过 `bun run sync:oh-story --dry-run`（上游仓库 `https://github.com/zenstory-ai/oh-story`）核对 `templates/oh-story/upstream/` 与 `overlay/` 兼容性。
