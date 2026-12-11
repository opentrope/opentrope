## OpenTrope 运行时与 Tavern 适配叠加层（story-setup）

- **OpenTrope 原生内置零手工部署**：
  - OpenTrope 已将 7 个写作子代理与 14 个 `/story-*` 技能原生注册为底座内置插件，不再需要把模板复制到 `.claude/`、`.opencode/` 或 `.codex/`；
  - 本技能聚焦初始化与检查 OpenTrope 项目及全局配置：
    1. 配置目录隔离：严格读写 `~/.config/opentrope`、`~/.local/share/opentrope` 与项目 `.opentrope/`（不静默读写官方 `opencode` 目录）；
    2. 三档模型槽配置：`opentrope.json` 中的 `main` / `planner` / `logistics`（使用 `providerID/modelID` 键）；
    3. 预设路由与资产导入：引导 `opentrope init`、`opentrope import-card`、`opentrope import-preset`、`opentrope import-chat`；
    4. 上游方法论同步检查：可通过 `bun run sync:oh-story --dry-run` 核对 `templates/oh-story/upstream/` 与 `overlay/` 兼容性。
