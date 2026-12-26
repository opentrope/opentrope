## OpenTrope 运行时与 Tavern 适配叠加层（story-short-scan）

- **退役 `browser-cdp` 与内置浏览器采集替代**：
  - OpenTrope 已彻底退役 `browser-cdp` 技能及依赖外部 `agent-browser` / `9222` 调试端口的脚本（`cdp-utils.js`、`dz-browse-scraper.js`、`heiyan-booklist-scraper.js`），**严禁调用 `/browser-cdp` 或 `agent-browser --cdp`**；
  - 零浏览器聚合脚本 `node scripts/aggregate-rank.js` 仍可在 CLI / TUI 与 Desktop 中直接运行；
  - 需要登录态或 JS 动态渲染的平台（点众、黑岩、番茄短故事、知乎盐言、七猫短篇等）：
    - **OpenTrope Desktop**（`tools.browser.*` 已附加）：先加载内置 `browser` 技能，直接使用 `tools.browser.tabs.open` / `wait` / `snapshot` / `evaluate` 在内嵌 Chromium 中读取榜单（可直接复用应用内登录态，如黑岩后台，无需外部 Chrome 或 `9222` 端口），整理为标准榜单 Markdown 存入 `扫榜/{YYYYMMDD}/` 后交 `aggregate-rank.js` 聚合；
    - **无头 CLI / TUI**（返回 `[browser.not_attached]`）：降级使用 `websearch` / Code Mode `fetch()`，或请作者在 OpenTrope Desktop 打开当前会话 / 粘贴榜单文字或截图，整理为标准格式后照常运行 `aggregate-rank.js` 聚合。
- 扫榜产出的 `短篇扫榜结论.md` 直接衔接 `story-short-write` 极速三文件流水线与 24 套短篇实证题材包；
- 扫榜过程保持 `tavern_scope: false` 客观数据提取，不挂载文风预设。
